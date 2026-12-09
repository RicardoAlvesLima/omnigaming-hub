// SPDX-License-Identifier: GPL-3.0-or-later

//! Thread que lê o controle físico com a SDL3 (inclusive com o Hub em segundo plano)
//! e aplica o perfil ativo: nada, controle Xbox virtual ou teclado e mouse.

use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sdl3::event::Event as SdlEvent;
use sdl3::gamepad::{Axis, Button, Gamepad, GamepadType};
use sdl3::joystick::JoystickId;
use serde::Serialize;

use crate::backend::{self, Availability, KbmSink, VirtualPad, VIRTUAL_PAD_NAME};
use crate::mapper::Mapper;
use crate::profile::{Mode, Profile};
use crate::state::{Btn, PadState};
use crate::xinput;

const TICK: Duration = Duration::from_millis(4); // 250 Hz
const GUIDE_HOLD: Duration = Duration::from_millis(800);
const COMBO_HOLD: Duration = Duration::from_millis(1000);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PadInfo {
    pub id: u32,
    pub name: String,
    /// xbox, playstation, nintendo ou generic
    pub family: String,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    pub pads: Vec<PadInfo>,
    pub profile: String,
    pub availability: Availability,
    pub pressed: Vec<Btn>,
    pub state: PadState,
    pub error: Option<String>,
}

#[allow(clippy::large_enum_variant)]
enum Cmd {
    SetProfile(Profile),
    Select(u32),
}

pub struct InputService {
    tx: Sender<Cmd>,
    status: Arc<Mutex<Status>>,
}

impl InputService {
    /// Inicia a thread. `on_return_to_hub` é chamado quando o jogador segura o botão
    /// Xbox/PS, ou Back + Start, para voltar ao Hub.
    pub fn start(on_return_to_hub: impl Fn() + Send + 'static) -> Self {
        let status = Arc::new(Mutex::new(Status {
            running: false,
            pads: vec![],
            profile: "off".into(),
            availability: backend::availability(),
            pressed: vec![],
            state: PadState::default(),
            error: None,
        }));
        let (tx, rx) = channel();
        let st = status.clone();
        thread::Builder::new()
            .name("hub-input".into())
            .spawn(move || {
                if let Err(e) = run(rx, st.clone(), Box::new(on_return_to_hub)) {
                    let mut s = st.lock().unwrap();
                    s.running = false;
                    s.error = Some(format!("Serviço de controles parou: {e}"));
                }
            })
            .expect("não foi possível criar a thread de controles");
        Self { tx, status }
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    pub fn set_profile(&self, p: Profile) {
        let _ = self.tx.send(Cmd::SetProfile(p));
    }

    pub fn select_pad(&self, id: u32) {
        let _ = self.tx.send(Cmd::Select(id));
    }

    /// Reavalia drivers (ex.: depois de instalar o ViGEmBus).
    pub fn recheck(&self) {
        self.status.lock().unwrap().availability = backend::availability();
    }
}

#[allow(clippy::large_enum_variant)]
enum Output {
    None,
    Pad(Box<dyn VirtualPad>),
    Kbm(Box<dyn KbmSink>, Mapper),
}

fn family(t: GamepadType) -> &'static str {
    match t {
        GamepadType::Xbox360 | GamepadType::XboxOne => "xbox",
        GamepadType::PS3 | GamepadType::PS4 | GamepadType::PS5 => "playstation",
        GamepadType::NintendoSwitchPro
        | GamepadType::NintendoSwitchJoyconLeft
        | GamepadType::NintendoSwitchJoyconRight
        | GamepadType::NintendoSwitchJoyconPair => "nintendo",
        _ => "generic",
    }
}

fn read(g: &Gamepad) -> PadState {
    let mut s = PadState::default();
    for (b, sb) in [
        (Btn::A, Button::South), (Btn::B, Button::East), (Btn::X, Button::West), (Btn::Y, Button::North),
        (Btn::Lb, Button::LeftShoulder), (Btn::Rb, Button::RightShoulder), (Btn::Back, Button::Back),
        (Btn::Start, Button::Start), (Btn::Guide, Button::Guide), (Btn::Ls, Button::LeftStick),
        (Btn::Rs, Button::RightStick), (Btn::Up, Button::DPadUp), (Btn::Down, Button::DPadDown),
        (Btn::Left, Button::DPadLeft), (Btn::Right, Button::DPadRight),
    ] {
        s.set(b, g.button(sb));
    }
    let ax = |a: Axis| (g.axis(a) as f32 / 32767.0).clamp(-1.0, 1.0);
    s.lx = ax(Axis::LeftX);
    s.ly = ax(Axis::LeftY);
    s.rx = ax(Axis::RightX);
    s.ry = ax(Axis::RightY);
    s.lt = ax(Axis::TriggerLeft).max(0.0);
    s.rt = ax(Axis::TriggerRight).max(0.0);
    s.set(Btn::Lt, s.lt > 0.5);
    s.set(Btn::Rt, s.rt > 0.5);
    s
}

fn run(rx: Receiver<Cmd>, status: Arc<Mutex<Status>>, on_return: Box<dyn Fn() + Send>) -> Result<(), String> {
    // Sem isto a SDL ignora o controle quando o Hub não está em foco (ou seja, durante o jogo).
    sdl3::hint::set("SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS", "1");
    let sdl = sdl3::init().map_err(|e| e.to_string())?;
    let gp = sdl.gamepad().map_err(|e| e.to_string())?;
    let mut pump = sdl.event_pump().map_err(|e| e.to_string())?;
    status.lock().unwrap().running = true;

    let mut pads: HashMap<JoystickId, Gamepad> = HashMap::new();
    let mut selected: Option<JoystickId> = None;
    let mut profile_id = String::from("off");
    let mut mode = Mode::Off;
    let mut out = Output::None;
    let mut virtual_since: Option<Instant> = None;
    let mut guide_since: Option<Instant> = None;
    let mut combo_since: Option<Instant> = None;
    let mut last = Instant::now();
    let mut error: Option<String> = None;

    loop {
        for ev in pump.poll_iter() {
            match ev {
                SdlEvent::GamepadAdded { which, .. } => {
                    let name = gp.name_for_id(which).unwrap_or_default();
                    let vendor = gp.vendor_for_id(which).unwrap_or(0);
                    let product = gp.product_for_id(which).unwrap_or(0);
                    // Não ler o nosso próprio controle virtual (no Windows ele aparece como um
                    // Xbox 360 comum logo depois de ser criado).
                    let just_plugged = virtual_since.is_some_and(|t| t.elapsed() < Duration::from_secs(3));
                    if name.contains(VIRTUAL_PAD_NAME) || (just_plugged && vendor == 0x045e && product == 0x028e) {
                        continue;
                    }
                    if let Ok(g) = gp.open(which) {
                        pads.insert(which, g);
                        if selected.is_none() {
                            selected = Some(which);
                        }
                    }
                }
                SdlEvent::GamepadRemoved { which, .. } => {
                    pads.remove(&which);
                    if selected == Some(which) {
                        selected = pads.keys().next().copied();
                    }
                }
                _ => {}
            }
        }

        while let Ok(cmd) = rx.try_recv() {
            match cmd {
                Cmd::SetProfile(p) => {
                    if let Output::Kbm(sink, mapper) = &mut out {
                        let _ = sink.send(&mapper.release_all());
                    }
                    out = Output::None; // derruba o dispositivo virtual anterior
                    virtual_since = None;
                    error = None;
                    profile_id = p.id;
                    mode = p.mode;
                }
                Cmd::Select(id) => {
                    let id = JoystickId::new(id);
                    if pads.contains_key(&id) {
                        selected = Some(id);
                    }
                }
            }
        }

        let state = selected.and_then(|id| pads.get(&id)).map(read).unwrap_or_default();
        let now = Instant::now();
        let dt = (now - last).as_secs_f32().min(0.05);
        last = now;

        // Voltar ao Hub: segurar Guide, ou Back + Start (o Guide do Xbox às vezes é tomado pela Game Bar).
        let guide = state.pressed(Btn::Guide);
        let combo = state.pressed(Btn::Back) && state.pressed(Btn::Start);
        guide_since = if guide { guide_since.or(Some(now)) } else { None };
        combo_since = if combo { combo_since.or(Some(now)) } else { None };
        if guide_since.is_some_and(|t| t.elapsed() >= GUIDE_HOLD) || combo_since.is_some_and(|t| t.elapsed() >= COMBO_HOLD) {
            guide_since = None;
            combo_since = None;
            if let Output::Kbm(sink, mapper) = &mut out {
                let _ = sink.send(&mapper.release_all());
            }
            out = Output::None;
            profile_id = "off".into();
            mode = Mode::Off;
            on_return();
        }

        // Abre a saída do perfil quando necessário. Se falhar, só tenta de novo ao trocar de perfil.
        if matches!(out, Output::None) && error.is_none() {
            match &mode {
                Mode::Off => {}
                Mode::Xinput => match backend::open_virtual_pad() {
                    Ok(p) => { out = Output::Pad(p); virtual_since = Some(now); }
                    Err(e) => error = Some(e),
                },
                Mode::KeyboardMouse(map) => match backend::open_kbm() {
                    Ok(s) => out = Output::Kbm(s, Mapper::new(map.clone())),
                    Err(e) => error = Some(e),
                },
            }
        }

        match &mut out {
            Output::None => {}
            Output::Pad(p) => {
                if let Err(e) = p.update(&xinput::report(&state)) {
                    error = Some(e);
                }
            }
            Output::Kbm(sink, mapper) => {
                let events = mapper.step(&state, dt);
                if let Err(e) = sink.send(&events) {
                    error = Some(e);
                }
            }
        }

        {
            let mut s = status.lock().unwrap();
            s.pads = pads
                .iter()
                .map(|(id, g)| PadInfo {
                    id: id.raw(),
                    name: g.name().unwrap_or_else(|| "Controle".into()),
                    family: family(g.r#type()).into(),
                    selected: selected == Some(*id),
                })
                .collect();
            s.pads.sort_by_key(|p| p.id);
            s.profile = profile_id.clone();
            s.pressed = state.pressed_list();
            s.state = state;
            s.error = error.clone();
        }

        thread::sleep(TICK);
    }
}
