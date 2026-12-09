// SPDX-License-Identifier: GPL-3.0-or-later

//! Transforma o estado do controle em eventos de teclado e mouse.
//! É puro (sem sistema operacional), para ser testado e reaproveitado em qualquer plataforma.

use std::collections::BTreeSet;

use crate::profile::{KbmMap, MouseButtonOrd, Output, StickMap};
use crate::state::{Btn, PadState};

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    KeyDown(String),
    KeyUp(String),
    MouseDown(MouseButtonOrd),
    MouseUp(MouseButtonOrd),
    MouseMove { dx: i32, dy: i32 },
    Scroll(i32),
}

const TRIGGER_ON: f32 = 0.55;
const TRIGGER_OFF: f32 = 0.45;
const STICK_ON: f32 = 0.5;
const STICK_OFF: f32 = 0.4;

pub struct Mapper {
    map: KbmMap,
    /// Saídas atualmente pressionadas. Várias entradas podem levar à mesma tecla.
    held: BTreeSet<Output>,
    lt: bool,
    rt: bool,
    stick_dirs: [bool; 8],
    mouse_acc: (f32, f32),
    scroll_acc: f32,
}

impl Mapper {
    pub fn new(map: KbmMap) -> Self {
        Self { map, held: BTreeSet::new(), lt: false, rt: false, stick_dirs: [false; 8], mouse_acc: (0.0, 0.0), scroll_acc: 0.0 }
    }

    /// Solta tudo: usado ao trocar de perfil ou ao desligar.
    pub fn release_all(&mut self) -> Vec<Event> {
        let out = std::mem::take(&mut self.held).into_iter().map(up).collect();
        self.lt = false;
        self.rt = false;
        self.stick_dirs = [false; 8];
        out
    }

    /// `dt` em segundos desde a última chamada.
    pub fn step(&mut self, s: &PadState, dt: f32) -> Vec<Event> {
        // gatilhos como botões, com histerese
        self.lt = if self.lt { s.lt > TRIGGER_OFF } else { s.lt > TRIGGER_ON };
        self.rt = if self.rt { s.rt > TRIGGER_OFF } else { s.rt > TRIGGER_ON };

        let mut wanted = BTreeSet::new();
        for (btn, out) in &self.map.buttons {
            let on = match btn {
                Btn::Lt => self.lt,
                Btn::Rt => self.rt,
                b => s.pressed(*b),
            };
            if on {
                wanted.insert(out.clone());
            }
        }

        let mut events = Vec::new();
        for (i, (stick, x, y)) in [(self.map.left_stick.clone(), s.lx, s.ly), (self.map.right_stick.clone(), s.rx, s.ry)].into_iter().enumerate() {
            match stick {
                StickMap::None => {}
                StickMap::Keys { up, down, left, right } => {
                    let dirs = &mut self.stick_dirs[i * 4..i * 4 + 4];
                    for (j, (v, key)) in [(-y, up), (y, down), (-x, left), (x, right)].into_iter().enumerate() {
                        dirs[j] = if dirs[j] { v > STICK_OFF } else { v > STICK_ON };
                        if dirs[j] {
                            wanted.insert(Output::Key(key));
                        }
                    }
                }
                StickMap::Mouse { speed, deadzone, curve } => {
                    let (vx, vy) = shape(x, y, deadzone, curve);
                    self.mouse_acc.0 += vx * speed * dt;
                    self.mouse_acc.1 += vy * speed * dt;
                    let (dx, dy) = (self.mouse_acc.0.trunc(), self.mouse_acc.1.trunc());
                    if dx != 0.0 || dy != 0.0 {
                        self.mouse_acc.0 -= dx;
                        self.mouse_acc.1 -= dy;
                        events.push(Event::MouseMove { dx: dx as i32, dy: dy as i32 });
                    }
                }
                StickMap::Scroll { speed } => {
                    let (_, vy) = shape(0.0, y, 0.2, 1.5);
                    self.scroll_acc += -vy * speed * dt;
                    let n = self.scroll_acc.trunc();
                    if n != 0.0 {
                        self.scroll_acc -= n;
                        events.push(Event::Scroll(n as i32));
                    }
                }
            }
        }

        // soltar primeiro, depois apertar: evita teclas presas ao trocar rápido
        let released: Vec<_> = self.held.difference(&wanted).cloned().collect();
        let pressed: Vec<_> = wanted.difference(&self.held).cloned().collect();
        let mut out: Vec<Event> = released.into_iter().map(up).collect();
        out.extend(pressed.into_iter().map(down));
        out.extend(events);
        self.held = wanted;
        out
    }
}

fn down(o: Output) -> Event {
    match o {
        Output::Key(k) => Event::KeyDown(k),
        Output::Mouse(b) => Event::MouseDown(b),
    }
}

fn up(o: Output) -> Event {
    match o {
        Output::Key(k) => Event::KeyUp(k),
        Output::Mouse(b) => Event::MouseUp(b),
    }
}

/// Zona morta radial + curva de resposta. Devolve um vetor com módulo entre 0 e 1.
pub fn shape(x: f32, y: f32, deadzone: f32, curve: f32) -> (f32, f32) {
    let m = (x * x + y * y).sqrt();
    if m <= deadzone || m == 0.0 {
        return (0.0, 0.0);
    }
    let scaled = ((m - deadzone) / (1.0 - deadzone)).min(1.0).powf(curve.max(0.1));
    (x / m * scaled, y / m * scaled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{builtin_profiles, Mode};

    fn fps() -> Mapper {
        let p = builtin_profiles().into_iter().find(|p| p.id == "kbm-fps").unwrap();
        let Mode::KeyboardMouse(m) = p.mode else { unreachable!() };
        Mapper::new(m)
    }

    #[test]
    fn button_press_and_release() {
        let mut m = fps();
        let mut s = PadState::default();
        s.set(Btn::A, true);
        assert_eq!(m.step(&s, 0.004), vec![Event::KeyDown("space".into())]);
        assert!(m.step(&s, 0.004).is_empty(), "segurar não repete");
        s.set(Btn::A, false);
        assert_eq!(m.step(&s, 0.004), vec![Event::KeyUp("space".into())]);
    }

    #[test]
    fn left_stick_becomes_wasd_with_hysteresis() {
        let mut m = fps();
        let s = PadState { ly: -0.6, ..Default::default() };
        assert_eq!(m.step(&s, 0.004), vec![Event::KeyDown("w".into())]);
        // entre STICK_OFF e STICK_ON continua apertado
        let s = PadState { ly: -0.45, ..Default::default() };
        assert!(m.step(&s, 0.004).is_empty());
        let s = PadState { ly: -0.3, ..Default::default() };
        assert_eq!(m.step(&s, 0.004), vec![Event::KeyUp("w".into())]);
    }

    #[test]
    fn trigger_becomes_click() {
        let mut m = fps();
        let s = PadState { rt: 0.9, ..Default::default() };
        assert_eq!(m.step(&s, 0.004), vec![Event::MouseDown(MouseButtonOrd::Left)]);
        let s = PadState { rt: 0.5, ..Default::default() };
        assert!(m.step(&s, 0.004).is_empty(), "histerese do gatilho");
        let s = PadState { rt: 0.1, ..Default::default() };
        assert_eq!(m.step(&s, 0.004), vec![Event::MouseUp(MouseButtonOrd::Left)]);
    }

    #[test]
    fn right_stick_moves_mouse_accumulating_subpixels() {
        let mut m = fps();
        let s = PadState { rx: 1.0, ..Default::default() };
        let mut total = 0;
        for _ in 0..250 {
            for e in m.step(&s, 0.004) {
                if let Event::MouseMove { dx, dy } = e {
                    assert_eq!(dy, 0);
                    total += dx;
                }
            }
        }
        // 1 segundo no máximo = velocidade do perfil (1400 px/s), sem perder frações
        assert!((1395..=1400).contains(&total), "total {total}");
    }

    #[test]
    fn deadzone_ignores_drift() {
        assert_eq!(shape(0.05, -0.08, 0.12, 1.8), (0.0, 0.0));
        let (x, y) = shape(1.0, 0.0, 0.12, 1.8);
        assert!((x - 1.0).abs() < 1e-6 && y == 0.0);
    }

    #[test]
    fn release_all_lets_go_of_everything() {
        let mut m = fps();
        let mut s = PadState { rt: 1.0, lx: 1.0, ..Default::default() };
        s.set(Btn::Ls, true);
        m.step(&s, 0.004);
        let mut released = m.release_all();
        released.sort_by_key(|e| format!("{e:?}"));
        assert_eq!(released.len(), 3);
        assert!(m.step(&PadState::default(), 0.004).is_empty());
    }
}
