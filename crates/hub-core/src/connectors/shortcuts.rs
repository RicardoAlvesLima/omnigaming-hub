// SPDX-License-Identifier: GPL-3.0-or-later

//! Conector de atalhos manuais: qualquer executável que o usuário adicionar
//! (jogos sem loja, emuladores, jogos antigos). Fica num `shortcuts.json`.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::connector::{Connector, ConnectorError};
use crate::model::{Art, Game, LaunchSpec};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shortcut {
    pub id: String,
    pub title: String,
    pub exe: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub working_dir: Option<String>,
    #[serde(default)]
    pub art: Art,
    pub last_played: Option<i64>,
}

/// O que a interface manda para criar um atalho.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewShortcut {
    pub title: String,
    pub exe: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub working_dir: Option<String>,
    #[serde(default)]
    pub art: Art,
}

#[derive(Default, Serialize, Deserialize)]
struct File {
    version: u32,
    shortcuts: Vec<Shortcut>,
}

pub struct ShortcutsConnector {
    path: PathBuf,
    lock: Mutex<()>,
}

impl ShortcutsConnector {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into(), lock: Mutex::new(()) }
    }

    fn load(&self) -> Result<File, ConnectorError> {
        match fs::read_to_string(&self.path) {
            Ok(text) => Ok(serde_json::from_str(&text)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(File { version: 1, shortcuts: vec![] }),
            Err(e) => Err(e.into()),
        }
    }

    fn save(&self, file: &File) -> Result<(), ConnectorError> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        // grava num temporário e renomeia, para não corromper o arquivo se o app cair
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(file)?)?;
        fs::rename(tmp, &self.path)?;
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<Shortcut>, ConnectorError> {
        Ok(self.load()?.shortcuts)
    }

    pub fn add(&self, new: NewShortcut) -> Result<Shortcut, ConnectorError> {
        let title = new.title.trim();
        if title.is_empty() || new.exe.trim().is_empty() {
            return Err(ConnectorError::Parse("nome e executável são obrigatórios".into()));
        }
        let _g = self.lock.lock().unwrap();
        let mut file = self.load()?;
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let s = Shortcut {
            id: format!("{:x}", nanos),
            title: title.to_string(),
            exe: new.exe.trim().to_string(),
            args: new.args,
            working_dir: new.working_dir.filter(|w| !w.trim().is_empty()),
            art: new.art,
            last_played: None,
        };
        file.version = 1;
        file.shortcuts.push(s.clone());
        self.save(&file)?;
        Ok(s)
    }

    pub fn remove(&self, id: &str) -> Result<bool, ConnectorError> {
        let _g = self.lock.lock().unwrap();
        let mut file = self.load()?;
        let before = file.shortcuts.len();
        file.shortcuts.retain(|s| s.id != id);
        let removed = file.shortcuts.len() != before;
        if removed {
            self.save(&file)?;
        }
        Ok(removed)
    }

    /// O Hub registra o próprio "último acesso" dos atalhos, já que não há loja para isso.
    pub fn touch(&self, id: &str, when: i64) -> Result<(), ConnectorError> {
        let _g = self.lock.lock().unwrap();
        let mut file = self.load()?;
        if let Some(s) = file.shortcuts.iter_mut().find(|s| s.id == id) {
            s.last_played = Some(when);
            self.save(&file)?;
        }
        Ok(())
    }
}

impl Connector for ShortcutsConnector {
    fn id(&self) -> &'static str {
        "shortcut"
    }

    fn label(&self) -> &'static str {
        "Atalho"
    }

    fn scan(&self) -> Result<Vec<Game>, ConnectorError> {
        Ok(self
            .list()?
            .into_iter()
            .map(|s| Game {
                id: format!("shortcut:{}", s.id),
                connector: "shortcut".into(),
                source_label: "Atalho".into(),
                installed: std::path::Path::new(&s.exe).exists(),
                title: s.title,
                size_bytes: None,
                last_played: s.last_played,
                playtime_minutes: None,
                subscription: None,
                art: s.art,
                launch: LaunchSpec::Exe { path: s.exe, args: s.args, working_dir: s.working_dir },
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_scan_touch_remove() {
        let tmp = tempfile::tempdir().unwrap();
        let c = ShortcutsConnector::new(tmp.path().join("cfg").join("shortcuts.json"));
        assert!(c.scan().unwrap().is_empty());

        let s = c
            .add(NewShortcut {
                title: "  Age of Empires II ".into(),
                exe: r"C:\Games\AoE2\empires2.exe".into(),
                args: vec!["NOSTARTUP".into()],
                working_dir: Some("".into()),
                art: Art::default(),
            })
            .unwrap();
        assert_eq!(s.title, "Age of Empires II");
        assert_eq!(s.working_dir, None);

        c.touch(&s.id, 42).unwrap();
        let games = c.scan().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].id, format!("shortcut:{}", s.id));
        assert_eq!(games[0].last_played, Some(42));

        assert!(c.remove(&s.id).unwrap());
        assert!(!c.remove(&s.id).unwrap());
        assert!(c.scan().unwrap().is_empty());
    }

    #[test]
    fn rejects_empty_title() {
        let tmp = tempfile::tempdir().unwrap();
        let c = ShortcutsConnector::new(tmp.path().join("s.json"));
        let r = c.add(NewShortcut { title: " ".into(), exe: "x.exe".into(), args: vec![], working_dir: None, art: Art::default() });
        assert!(r.is_err());
    }
}
