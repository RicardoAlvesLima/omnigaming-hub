// SPDX-License-Identifier: GPL-3.0-or-later

//! Converte o estado do controle num relatório de controle Xbox 360 (o formato do XInput).

use crate::state::{Btn, PadState};

/// Mesmo layout do `XINPUT_GAMEPAD`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct XReport {
    pub buttons: u16,
    pub left_trigger: u8,
    pub right_trigger: u8,
    pub thumb_lx: i16,
    pub thumb_ly: i16,
    pub thumb_rx: i16,
    pub thumb_ry: i16,
}

pub const UP: u16 = 0x0001;
pub const DOWN: u16 = 0x0002;
pub const LEFT: u16 = 0x0004;
pub const RIGHT: u16 = 0x0008;
pub const START: u16 = 0x0010;
pub const BACK: u16 = 0x0020;
pub const LTHUMB: u16 = 0x0040;
pub const RTHUMB: u16 = 0x0080;
pub const LB: u16 = 0x0100;
pub const RB: u16 = 0x0200;
pub const GUIDE: u16 = 0x0400;
pub const A: u16 = 0x1000;
pub const B: u16 = 0x2000;
pub const X: u16 = 0x4000;
pub const Y: u16 = 0x8000;

fn axis(v: f32) -> i16 {
    (v.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn trigger(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

pub fn report(s: &PadState) -> XReport {
    let pairs = [
        (Btn::Up, UP), (Btn::Down, DOWN), (Btn::Left, LEFT), (Btn::Right, RIGHT),
        (Btn::Start, START), (Btn::Back, BACK), (Btn::Ls, LTHUMB), (Btn::Rs, RTHUMB),
        (Btn::Lb, LB), (Btn::Rb, RB), (Btn::Guide, GUIDE),
        (Btn::A, A), (Btn::B, B), (Btn::X, X), (Btn::Y, Y),
    ];
    let buttons = pairs.iter().filter(|(b, _)| s.pressed(*b)).fold(0, |acc, (_, bit)| acc | bit);
    XReport {
        buttons,
        left_trigger: trigger(s.lt),
        right_trigger: trigger(s.rt),
        // XInput usa Y positivo para cima; a SDL, para baixo.
        thumb_lx: axis(s.lx),
        thumb_ly: axis(-s.ly),
        thumb_rx: axis(s.rx),
        thumb_ry: axis(-s.ry),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_buttons_axes_and_inverts_y() {
        let mut s = PadState { lx: -1.0, ly: -1.0, rt: 1.0, ..Default::default() };
        s.set(Btn::A, true);
        s.set(Btn::Lb, true);
        let r = report(&s);
        assert_eq!(r.buttons, A | LB);
        assert_eq!(r.thumb_lx, -32767);
        assert_eq!(r.thumb_ly, 32767, "empurrar para cima é positivo no XInput");
        assert_eq!(r.right_trigger, 255);
        assert_eq!(r.left_trigger, 0);
    }
}
