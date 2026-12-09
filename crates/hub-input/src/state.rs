// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};

/// Botões no layout Xbox (A embaixo, B à direita). No DualSense: A = ✕, B = ○, X = □, Y = △.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Btn {
    A, B, X, Y, Lb, Rb, Back, Start, Guide, Ls, Rs, Up, Down, Left, Right,
    /// Gatilhos tratados como botão (com histerese) no modo teclado e mouse.
    Lt, Rt,
}

impl Btn {
    pub const ALL: [Btn; 17] = [
        Btn::A, Btn::B, Btn::X, Btn::Y, Btn::Lb, Btn::Rb, Btn::Back, Btn::Start, Btn::Guide,
        Btn::Ls, Btn::Rs, Btn::Up, Btn::Down, Btn::Left, Btn::Right, Btn::Lt, Btn::Rt,
    ];
    fn bit(self) -> u32 {
        1 << (self as u32)
    }
}

/// Estado de um controle num instante. Eixos de -1 a 1 (Y positivo para baixo, como na SDL),
/// gatilhos de 0 a 1.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PadState {
    #[serde(skip)]
    pub buttons: u32,
    pub lx: f32,
    pub ly: f32,
    pub rx: f32,
    pub ry: f32,
    pub lt: f32,
    pub rt: f32,
}

impl PadState {
    pub fn pressed(&self, b: Btn) -> bool {
        self.buttons & b.bit() != 0
    }
    pub fn set(&mut self, b: Btn, on: bool) {
        if on { self.buttons |= b.bit() } else { self.buttons &= !b.bit() }
    }
    pub fn pressed_list(&self) -> Vec<Btn> {
        Btn::ALL.into_iter().filter(|b| self.pressed(*b)).collect()
    }
}
