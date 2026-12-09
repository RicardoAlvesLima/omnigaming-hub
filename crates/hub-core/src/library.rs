// SPDX-License-Identifier: GPL-3.0-or-later

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use serde::Serialize;

use crate::connector::{Connector, Os};
use crate::connectors::shortcuts::ShortcutsConnector;
use crate::connectors::steam::SteamConnector;
use crate::connectors::xbox::XboxConnector;
use crate::model::Game;

/// Situação de cada conector na última leitura, para a interface mostrar.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorStatus {
    pub id: String,
    pub label: String,
    pub ok: bool,
    /// O conector funciona neste sistema. Se não, não é lido e a interface avisa.
    pub supported: bool,
    /// Sistemas em que o conector funciona.
    pub platforms: Vec<Os>,
    pub games: usize,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub games: Vec<Game>,
    pub connectors: Vec<ConnectorStatus>,
}

/// Junta os jogos de todos os conectores.
pub struct Library {
    connectors: Vec<Arc<dyn Connector>>,
    cache: RwLock<Vec<Game>>,
}

impl Library {
    pub fn new(connectors: Vec<Arc<dyn Connector>>) -> Self {
        Self { connectors, cache: RwLock::new(vec![]) }
    }

    /// Conectores da v1: Steam detectada no sistema, Xbox/Game Pass e atalhos em `config_dir`.
    pub fn with_defaults(
        config_dir: impl Into<PathBuf>,
    ) -> (Self, Arc<SteamConnector>, Arc<XboxConnector>, Arc<ShortcutsConnector>) {
        let config_dir = config_dir.into();
        let steam = Arc::new(SteamConnector::detect_with_web(&config_dir));
        let shortcuts = Arc::new(ShortcutsConnector::new(config_dir.join("shortcuts.json")));
        let xbox = Arc::new(XboxConnector::new(&config_dir));
        let lib = Self::new(vec![steam.clone(), xbox.clone(), shortcuts.clone()]);
        (lib, steam, xbox, shortcuts)
    }

    pub fn refresh(&self) -> Snapshot {
        let mut games = Vec::new();
        let mut status = Vec::new();
        for c in &self.connectors {
            let platforms = c.platforms().to_vec();
            if !platforms.contains(&Os::current()) {
                status.push(ConnectorStatus {
                    id: c.id().into(),
                    label: c.label().into(),
                    ok: true,
                    supported: false,
                    platforms,
                    games: 0,
                    message: None,
                });
                continue;
            }
            match c.scan() {
                Ok(found) => {
                    status.push(ConnectorStatus {
                        id: c.id().into(),
                        label: c.label().into(),
                        ok: true,
                        supported: true,
                        platforms,
                        games: found.len(),
                        message: c.notice(),
                    });
                    games.extend(found);
                }
                Err(e) => status.push(ConnectorStatus {
                    id: c.id().into(),
                    label: c.label().into(),
                    ok: false,
                    supported: true,
                    platforms,
                    games: 0,
                    message: Some(e.to_string()),
                }),
            }
        }
        games.sort_by_key(|g| g.title.to_lowercase());
        *self.cache.write().unwrap() = games.clone();
        Snapshot { games, connectors: status }
    }

    pub fn find(&self, id: &str) -> Option<Game> {
        self.cache.read().unwrap().iter().find(|g| g.id == id).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connector::ConnectorError;
    use crate::model::{Art, LaunchSpec};

    struct Fake(&'static str, Result<Vec<&'static str>, ()>);
    impl Connector for Fake {
        fn id(&self) -> &'static str { self.0 }
        fn label(&self) -> &'static str { self.0 }
        fn scan(&self) -> Result<Vec<Game>, ConnectorError> {
            match &self.1 {
                Err(()) => Err(ConnectorError::NotFound(self.0.into())),
                Ok(titles) => Ok(titles
                    .iter()
                    .map(|t| Game {
                        id: format!("{}:{t}", self.0),
                        connector: self.0.into(),
                        source_label: self.0.into(),
                        title: (*t).into(),
                        installed: true,
                        size_bytes: None,
                        last_played: None,
                        playtime_minutes: None,
                        subscription: None,
                        art: Art::default(),
                        launch: LaunchSpec::Uri { uri: "steam://x".into() },
                    })
                    .collect()),
            }
        }
    }

    struct WindowsOnly;
    impl Connector for WindowsOnly {
        fn id(&self) -> &'static str { "w" }
        fn label(&self) -> &'static str { "W" }
        fn platforms(&self) -> &'static [Os] { &[Os::Windows] }
        fn scan(&self) -> Result<Vec<Game>, ConnectorError> { panic!("não deve ser lido fora do Windows") }
    }

    #[test]
    fn connector_for_another_os_is_skipped_and_reported() {
        let lib = Library::new(vec![Arc::new(WindowsOnly)]);
        if !cfg!(windows) {
            let st = lib.refresh().connectors.remove(0);
            assert!(!st.supported);
            assert_eq!(st.platforms, vec![Os::Windows]);
            assert!(st.ok && st.message.is_none());
        }
    }

    #[test]
    fn one_broken_connector_does_not_hide_the_others() {
        let lib = Library::new(vec![Arc::new(Fake("a", Ok(vec!["zeta", "Alfa"]))), Arc::new(Fake("b", Err(())))]);
        let snap = lib.refresh();
        assert_eq!(snap.games.iter().map(|g| g.title.as_str()).collect::<Vec<_>>(), ["Alfa", "zeta"]);
        assert!(snap.connectors[0].ok);
        assert!(!snap.connectors[1].ok);
        assert!(lib.find("a:zeta").is_some());
    }
}
