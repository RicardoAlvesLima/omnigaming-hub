// SPDX-License-Identifier: GPL-3.0-or-later

use crate::model::Game;

#[derive(Debug, thiserror::Error)]
pub enum ConnectorError {
    #[error("{0} não foi encontrado neste PC")]
    NotFound(String),
    #[error("erro de leitura: {0}")]
    Io(#[from] std::io::Error),
    #[error("arquivo inválido: {0}")]
    Parse(String),
    #[error("JSON inválido: {0}")]
    Json(#[from] serde_json::Error),
}

/// Sistema operacional em que um conector funciona.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Windows,
    Linux,
    Macos,
}

impl Os {
    pub const ALL: &'static [Os] = &[Os::Windows, Os::Linux, Os::Macos];

    pub fn current() -> Os {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::Macos
        } else {
            Os::Linux
        }
    }
}

/// Cada loja ou fonte de jogos implementa esta interface.
///
/// Para adicionar uma integração nova (Epic, GOG, Xbox...), crie um módulo em
/// `connectors/`, implemente `Connector` e registre-o em [`crate::Library::with_defaults`].
pub trait Connector: Send + Sync {
    /// Id curto e estável, usado como prefixo do id do jogo.
    fn id(&self) -> &'static str;
    /// Nome para a interface.
    fn label(&self) -> &'static str;
    /// Sistemas em que o conector funciona. Em outros, a biblioteca nem é lida e a interface avisa.
    fn platforms(&self) -> &'static [Os] {
        Os::ALL
    }
    /// Lê a biblioteca. Deve ser rápido e não precisa de rede.
    fn scan(&self) -> Result<Vec<Game>, ConnectorError>;
    /// Aviso para a interface depois do `scan` (ex.: "sem internet, usando cache").
    fn notice(&self) -> Option<String> {
        None
    }
}
