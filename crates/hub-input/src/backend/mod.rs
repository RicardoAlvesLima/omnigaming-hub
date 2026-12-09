// SPDX-License-Identifier: GPL-3.0-or-later

//! Saídas de cada sistema. Tudo fica atrás de dois traits para o resto do código
//! não depender de driver: se o ViGEmBus deixar de funcionar, só este módulo muda.

use serde::Serialize;

use crate::mapper::Event;
use crate::xinput::XReport;

pub trait VirtualPad: Send {
    fn update(&mut self, report: &XReport) -> Result<(), String>;
}

pub trait KbmSink: Send {
    fn send(&mut self, events: &[Event]) -> Result<(), String>;
}

/// Se cada saída está disponível neste PC, com uma mensagem para a interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    pub virtual_pad: Check,
    pub keyboard_mouse: Check,
}

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub ok: bool,
    pub message: String,
}

impl Check {
    pub fn ok(msg: &str) -> Self {
        Self { ok: true, message: msg.into() }
    }
    pub fn fail(msg: impl Into<String>) -> Self {
        Self { ok: false, message: msg.into() }
    }
}

/// Nome que damos ao controle virtual, para a própria SDL ignorá-lo.
pub const VIRTUAL_PAD_NAME: &str = "OmniGaming Hub Virtual Pad";

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::{availability, open_kbm, open_virtual_pad};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use self::linux::{availability, open_kbm, open_virtual_pad};

#[cfg(not(any(windows, target_os = "linux")))]
mod other {
    use super::*;
    pub fn availability() -> Availability {
        Availability {
            virtual_pad: Check::fail("Ainda não suportado neste sistema"),
            keyboard_mouse: Check::fail("Ainda não suportado neste sistema"),
        }
    }
    pub fn open_virtual_pad() -> Result<Box<dyn VirtualPad>, String> {
        Err("Ainda não suportado neste sistema".into())
    }
    pub fn open_kbm() -> Result<Box<dyn KbmSink>, String> {
        Err("Ainda não suportado neste sistema".into())
    }
}
#[cfg(not(any(windows, target_os = "linux")))]
pub use other::{availability, open_kbm, open_virtual_pad};
