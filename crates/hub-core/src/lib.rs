// OmniGaming Hub
// Copyright (C) 2026 Ricardo Alves Lima
// SPDX-License-Identifier: GPL-3.0-or-later

//! Núcleo do OmniGaming Hub.
//!
//! Tudo que não depende da janela fica aqui: o modelo de jogo, a interface
//! [`Connector`] que cada loja implementa, os conectores da v1 (Steam e atalhos
//! manuais) e o lançamento de jogos. O app Tauri só orquestra.

pub mod connector;
pub mod connectors;
pub mod launch;
pub mod library;
pub mod model;
pub mod pb;
pub mod vdf;

pub use connector::{Connector, ConnectorError};
pub use library::Library;
pub use model::{Art, Game, LaunchSpec};
