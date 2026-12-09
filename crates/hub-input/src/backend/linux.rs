// SPDX-License-Identifier: GPL-3.0-or-later

//! Linux: uinput para o controle Xbox virtual e para teclado/mouse.
//! Precisa de acesso a /dev/uinput (o pacote instala uma regra udev para o usuário logado).

use evdev::uinput::VirtualDevice;
use evdev::{
    AbsInfo, AbsoluteAxisCode, AttributeSet, BusType, EventType, InputEvent, InputId, KeyCode, RelativeAxisCode,
    UinputAbsSetup,
};

use super::{Availability, Check, KbmSink, VirtualPad, VIRTUAL_PAD_NAME};
use crate::keys;
use crate::mapper::Event;
use crate::profile::MouseButtonOrd;
use crate::xinput::{self, XReport};

const UINPUT_HELP: &str =
    "Sem acesso a /dev/uinput. Reinstale o pacote (ele traz a regra udev) ou rode: sudo modprobe uinput";

fn can_open_uinput() -> bool {
    std::fs::OpenOptions::new().write(true).open("/dev/uinput").is_ok()
}

pub fn availability() -> Availability {
    let check = if can_open_uinput() { Check::ok("uinput disponível") } else { Check::fail(UINPUT_HELP) };
    Availability { virtual_pad: check.clone(), keyboard_mouse: check }
}

fn err(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied || e.kind() == std::io::ErrorKind::NotFound {
        UINPUT_HELP.into()
    } else {
        e.to_string()
    }
}

// ---------- controle Xbox virtual ----------

const PAD_BUTTONS: [(u16, KeyCode); 11] = [
    (xinput::A, KeyCode::BTN_SOUTH), (xinput::B, KeyCode::BTN_EAST), (xinput::X, KeyCode::BTN_NORTH),
    (xinput::Y, KeyCode::BTN_WEST), (xinput::LB, KeyCode::BTN_TL), (xinput::RB, KeyCode::BTN_TR),
    (xinput::BACK, KeyCode::BTN_SELECT), (xinput::START, KeyCode::BTN_START), (xinput::GUIDE, KeyCode::BTN_MODE),
    (xinput::LTHUMB, KeyCode::BTN_THUMBL), (xinput::RTHUMB, KeyCode::BTN_THUMBR),
];

struct UinputPad {
    dev: VirtualDevice,
    last: XReport,
}

pub fn open_virtual_pad() -> Result<Box<dyn VirtualPad>, String> {
    let keys: AttributeSet<KeyCode> = PAD_BUTTONS.iter().map(|(_, k)| *k).collect();
    let stick = AbsInfo::new(0, -32768, 32767, 16, 128, 0);
    let trig = AbsInfo::new(0, 0, 255, 0, 0, 0);
    let hat = AbsInfo::new(0, -1, 1, 0, 0, 0);
    let mut b = VirtualDevice::builder()
        .map_err(err)?
        .name(VIRTUAL_PAD_NAME)
        // Mesmo vendor/product de um controle Xbox 360 com fio: SDL, Proton e jogos o reconhecem.
        .input_id(InputId::new(BusType::BUS_USB, 0x045e, 0x028e, 0x0114))
        .with_keys(&keys)
        .map_err(err)?;
    for (code, info) in [
        (AbsoluteAxisCode::ABS_X, stick), (AbsoluteAxisCode::ABS_Y, stick),
        (AbsoluteAxisCode::ABS_RX, stick), (AbsoluteAxisCode::ABS_RY, stick),
        (AbsoluteAxisCode::ABS_Z, trig), (AbsoluteAxisCode::ABS_RZ, trig),
        (AbsoluteAxisCode::ABS_HAT0X, hat), (AbsoluteAxisCode::ABS_HAT0Y, hat),
    ] {
        b = b.with_absolute_axis(&UinputAbsSetup::new(code, info)).map_err(err)?;
    }
    let dev = b.build().map_err(err)?;
    Ok(Box::new(UinputPad { dev, last: XReport::default() }))
}

impl VirtualPad for UinputPad {
    fn update(&mut self, r: &XReport) -> Result<(), String> {
        if *r == self.last {
            return Ok(());
        }
        let mut ev = Vec::with_capacity(20);
        for (bit, key) in PAD_BUTTONS {
            if (r.buttons ^ self.last.buttons) & bit != 0 {
                ev.push(InputEvent::new(EventType::KEY.0, key.0, i32::from(r.buttons & bit != 0)));
            }
        }
        let hx = i32::from(r.buttons & xinput::RIGHT != 0) - i32::from(r.buttons & xinput::LEFT != 0);
        let hy = i32::from(r.buttons & xinput::DOWN != 0) - i32::from(r.buttons & xinput::UP != 0);
        let abs = |c: AbsoluteAxisCode, v: i32| InputEvent::new(EventType::ABSOLUTE.0, c.0, v);
        ev.extend([
            abs(AbsoluteAxisCode::ABS_X, r.thumb_lx as i32),
            abs(AbsoluteAxisCode::ABS_Y, -(r.thumb_ly as i32)), // evdev: positivo para baixo
            abs(AbsoluteAxisCode::ABS_RX, r.thumb_rx as i32),
            abs(AbsoluteAxisCode::ABS_RY, -(r.thumb_ry as i32)),
            abs(AbsoluteAxisCode::ABS_Z, r.left_trigger as i32),
            abs(AbsoluteAxisCode::ABS_RZ, r.right_trigger as i32),
            abs(AbsoluteAxisCode::ABS_HAT0X, hx),
            abs(AbsoluteAxisCode::ABS_HAT0Y, hy),
        ]);
        self.last = *r;
        self.dev.emit(&ev).map_err(|e| e.to_string())
    }
}

// ---------- teclado e mouse ----------

struct UinputKbm {
    dev: VirtualDevice,
}

pub fn open_kbm() -> Result<Box<dyn KbmSink>, String> {
    let mut keys: AttributeSet<KeyCode> = keys::all_names().filter_map(keys::lookup).map(|k| KeyCode(k.linux)).collect();
    for k in [KeyCode::BTN_LEFT, KeyCode::BTN_RIGHT, KeyCode::BTN_MIDDLE] {
        keys.insert(k);
    }
    let rel = AttributeSet::from_iter([RelativeAxisCode::REL_X, RelativeAxisCode::REL_Y, RelativeAxisCode::REL_WHEEL]);
    let dev = VirtualDevice::builder()
        .map_err(err)?
        .name("OmniGaming Hub Keyboard Mouse")
        .with_keys(&keys)
        .map_err(err)?
        .with_relative_axes(&rel)
        .map_err(err)?
        .build()
        .map_err(err)?;
    Ok(Box::new(UinputKbm { dev }))
}

impl KbmSink for UinputKbm {
    fn send(&mut self, events: &[Event]) -> Result<(), String> {
        let key = |code: u16, v: i32| InputEvent::new(EventType::KEY.0, code, v);
        let rel = |c: RelativeAxisCode, v: i32| InputEvent::new(EventType::RELATIVE.0, c.0, v);
        let btn = |b: &MouseButtonOrd| match b {
            MouseButtonOrd::Left => KeyCode::BTN_LEFT.0,
            MouseButtonOrd::Right => KeyCode::BTN_RIGHT.0,
            MouseButtonOrd::Middle => KeyCode::BTN_MIDDLE.0,
        };
        let ev: Vec<InputEvent> = events
            .iter()
            .flat_map(|e| -> Vec<InputEvent> {
                match e {
                    Event::KeyDown(k) => keys::lookup(k).map(|c| vec![key(c.linux, 1)]).unwrap_or_default(),
                    Event::KeyUp(k) => keys::lookup(k).map(|c| vec![key(c.linux, 0)]).unwrap_or_default(),
                    Event::MouseDown(b) => vec![key(btn(b), 1)],
                    Event::MouseUp(b) => vec![key(btn(b), 0)],
                    Event::MouseMove { dx, dy } => vec![rel(RelativeAxisCode::REL_X, *dx), rel(RelativeAxisCode::REL_Y, *dy)],
                    Event::Scroll(n) => vec![rel(RelativeAxisCode::REL_WHEEL, *n)],
                }
            })
            .collect();
        if ev.is_empty() {
            return Ok(());
        }
        self.dev.emit(&ev).map_err(|e| e.to_string())
    }
}
