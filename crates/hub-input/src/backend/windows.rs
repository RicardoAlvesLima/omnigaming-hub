// SPDX-License-Identifier: GPL-3.0-or-later

//! Windows: controle Xbox virtual pelo ViGEmBus; teclado e mouse pelo SendInput.

use std::mem::size_of;

use vigem_client::{Client, TargetId, XButtons, XGamepad, Xbox360Wired};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT,
};

use super::{Availability, Check, KbmSink, VirtualPad};
use crate::keys;
use crate::mapper::Event;
use crate::profile::MouseButtonOrd;
use crate::xinput::XReport;

const VIGEM_URL: &str = "https://github.com/nefarius/ViGEmBus/releases";

pub fn availability() -> Availability {
    let virtual_pad = match Client::connect() {
        Ok(_) => Check::ok("ViGEmBus instalado"),
        Err(_) => Check::fail(format!("ViGEmBus não encontrado. Instale em {VIGEM_URL}")),
    };
    Availability { virtual_pad, keyboard_mouse: Check::ok("SendInput do Windows") }
}

struct Vigem {
    target: Xbox360Wired<Client>,
}

impl VirtualPad for Vigem {
    fn update(&mut self, r: &XReport) -> Result<(), String> {
        let g = XGamepad {
            buttons: XButtons(r.buttons),
            left_trigger: r.left_trigger,
            right_trigger: r.right_trigger,
            thumb_lx: r.thumb_lx,
            thumb_ly: r.thumb_ly,
            thumb_rx: r.thumb_rx,
            thumb_ry: r.thumb_ry,
        };
        self.target.update(&g).map_err(|e| format!("ViGEm: {e:?}"))
    }
}

impl Drop for Vigem {
    fn drop(&mut self) {
        let _ = self.target.unplug();
    }
}

pub fn open_virtual_pad() -> Result<Box<dyn VirtualPad>, String> {
    let client = Client::connect().map_err(|_| format!("ViGEmBus não encontrado. Instale em {VIGEM_URL}"))?;
    let mut target = Xbox360Wired::new(client, TargetId::XBOX360_WIRED);
    target.plugin().map_err(|e| format!("ViGEm plugin: {e:?}"))?;
    target.wait_ready().map_err(|e| format!("ViGEm: {e:?}"))?;
    Ok(Box::new(Vigem { target }))
}

struct SendInputSink;

fn key_input(name: &str, up: bool) -> Option<INPUT> {
    let k = keys::lookup(name)?;
    // Scancode em vez de virtual-key: jogos com DirectInput só enxergam scancodes.
    let scan = unsafe { MapVirtualKeyW(k.windows_vk as u32, MAPVK_VK_TO_VSC) } as u16;
    let mut flags = KEYEVENTF_SCANCODE;
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    if k.extended {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    Some(INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: 0, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    })
}

fn mouse_input(dx: i32, dy: i32, data: i32, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as _, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    }
}

impl KbmSink for SendInputSink {
    fn send(&mut self, events: &[Event]) -> Result<(), String> {
        let inputs: Vec<INPUT> = events
            .iter()
            .filter_map(|e| match e {
                Event::KeyDown(k) => key_input(k, false),
                Event::KeyUp(k) => key_input(k, true),
                Event::MouseDown(b) | Event::MouseUp(b) => {
                    let down = matches!(e, Event::MouseDown(_));
                    let f = match (b, down) {
                        (MouseButtonOrd::Left, true) => MOUSEEVENTF_LEFTDOWN,
                        (MouseButtonOrd::Left, false) => MOUSEEVENTF_LEFTUP,
                        (MouseButtonOrd::Right, true) => MOUSEEVENTF_RIGHTDOWN,
                        (MouseButtonOrd::Right, false) => MOUSEEVENTF_RIGHTUP,
                        (MouseButtonOrd::Middle, true) => MOUSEEVENTF_MIDDLEDOWN,
                        (MouseButtonOrd::Middle, false) => MOUSEEVENTF_MIDDLEUP,
                    };
                    Some(mouse_input(0, 0, 0, f))
                }
                Event::MouseMove { dx, dy } => Some(mouse_input(*dx, *dy, 0, MOUSEEVENTF_MOVE)),
                Event::Scroll(n) => Some(mouse_input(0, 0, n * 120, MOUSEEVENTF_WHEEL)),
            })
            .collect();
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() { Ok(()) } else { Err("SendInput bloqueado (janela de administrador em foco?)".into()) }
    }
}

pub fn open_kbm() -> Result<Box<dyn KbmSink>, String> {
    Ok(Box::new(SendInputSink))
}
