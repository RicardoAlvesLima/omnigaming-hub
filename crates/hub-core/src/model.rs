// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};

/// Um jogo como a interface enxerga, venha de qual conector vier.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    /// Identificador global: `"<conector>:<id local>"`, por exemplo `steam:1145360`.
    pub id: String,
    /// Id do conector que encontrou o jogo (`steam`, `shortcut`, ...).
    pub connector: String,
    /// Nome que a interface mostra para a origem ("Steam", "Atalho").
    pub source_label: String,
    pub title: String,
    pub installed: bool,
    pub size_bytes: Option<u64>,
    /// Último acesso, em segundos Unix.
    pub last_played: Option<i64>,
    pub playtime_minutes: Option<u64>,
    /// Assinatura que dá acesso ao jogo, quando há (ex.: "Game Pass").
    #[serde(default)]
    pub subscription: Option<String>,
    pub art: Art,
    pub launch: LaunchSpec,
}

/// Imagens do jogo. Cada campo é um caminho local ou uma URL https.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Art {
    /// Capa vertical (600x900 na Steam).
    pub portrait: Option<String>,
    /// Cartão horizontal (header 460x215 na Steam).
    pub landscape: Option<String>,
    /// Arte larga para o destaque (library_hero na Steam).
    pub hero: Option<String>,
    /// Logo com fundo transparente.
    pub logo: Option<String>,
}

/// Como abrir o jogo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LaunchSpec {
    /// Abre uma URI registrada no sistema, como `steam://rungameid/570`.
    Uri { uri: String },
    /// Roda um executável diretamente.
    #[serde(rename_all = "camelCase")]
    Exe {
        path: String,
        #[serde(default)]
        args: Vec<String>,
        working_dir: Option<String>,
    },
}
