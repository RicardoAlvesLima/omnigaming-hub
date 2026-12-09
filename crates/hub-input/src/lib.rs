// OmniGaming Hub
// Copyright (C) 2026 Ricardo Alves Lima
// SPDX-License-Identifier: GPL-3.0-or-later

//! Serviço de controles do OmniGaming Hub.
//!
//! - [`state`]: estado normalizado de um controle, independente de marca;
//! - [`profile`]: perfis (desligado, controle Xbox virtual, teclado e mouse) e modelos prontos;
//! - [`mapper`]: transforma o estado do controle em teclas e movimentos de mouse;
//! - [`xinput`]: transforma o estado do controle num relatório de controle Xbox;
//! - [`backend`]: saídas de cada sistema (ViGEmBus e SendInput no Windows, uinput no Linux);
//! - `service` (feature `sdl`): a thread que lê o controle físico com a SDL3 e aplica o perfil.

pub mod backend;
pub mod keys;
pub mod mapper;
pub mod profile;
pub mod state;
pub mod xinput;

#[cfg(feature = "sdl")]
pub mod service;

pub use profile::{builtin_profiles, Mode, Profile};
pub use state::{Btn, PadState};
