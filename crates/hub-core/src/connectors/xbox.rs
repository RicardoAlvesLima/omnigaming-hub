// SPDX-License-Identifier: GPL-3.0-or-later

//! Conector do Xbox / Game Pass (Windows).
//!
//! Junta três fontes, ligadas pelo nome de família do pacote (PFN):
//! 1. jogos instalados, lidos do disco (`xbox_installed`), abertos por `shell:AppsFolder`;
//! 2. biblioteca da conta (titlehub), com horas e último acesso (`xbox_web`);
//! 3. catálogo do Game Pass de PC, com capas e tamanho.
//!
//! Instalar abre a página do jogo na loja/app Xbox (`ms-windows-store://pdp`): a API de instalação
//! da Microsoft é restrita a apps dela. O progresso é estimado pelo tamanho da pasta no disco.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::connector::{Connector, ConnectorError, Os};
use crate::model::{Art, Game, LaunchSpec};

use super::steam::InstallProgress;
use super::xbox_installed::{self as installed, InstalledPackage};
use super::xbox_web::{XboxTitle, XboxWeb};

pub const GAME_PASS: &str = "Game Pass";

pub struct XboxConnector {
    web: XboxWeb,
    /// Pastas de jogos fixas (testes). Vazio = descobrir pelos discos com `.GamingRoot`.
    roots: Option<Vec<PathBuf>>,
}

impl XboxConnector {
    pub fn new(config_dir: &Path) -> Self {
        Self { web: XboxWeb::new(config_dir), roots: None }
    }

    pub fn web(&self) -> &XboxWeb {
        &self.web
    }

    fn roots(&self) -> Vec<PathBuf> {
        self.roots.clone().unwrap_or_else(installed::game_roots)
    }

    fn enabled(&self) -> bool {
        cfg!(windows) || self.roots.is_some()
    }

    /// Progresso estimado de uma instalação feita pelo app Xbox.
    pub fn install_progress(&self, pfn: &str, title: &str, total_bytes: u64) -> InstallProgress {
        let roots = self.roots();
        let mut out = InstallProgress { started: false, installed: false, bytes_done: 0, bytes_total: total_bytes };
        if installed::scan(&roots).iter().any(|p| p.pfn == pfn) {
            out.started = true;
            out.installed = true;
            out.bytes_done = total_bytes;
            return out;
        }
        if let Some(dir) = installed::find_dir_by_title(&roots, title) {
            out.started = true;
            out.bytes_done = installed::dir_size(&dir, 200_000);
        }
        out
    }
}

impl Connector for XboxConnector {
    fn id(&self) -> &'static str {
        "xbox"
    }

    fn label(&self) -> &'static str {
        "Xbox"
    }

    /// Só Windows por enquanto: o app Xbox e o `shell:AppsFolder` são do Windows.
    fn platforms(&self) -> &'static [Os] {
        &[Os::Windows]
    }

    fn scan(&self) -> Result<Vec<Game>, ConnectorError> {
        if !self.enabled() {
            return Ok(vec![]);
        }
        let packages = installed::scan(&self.roots());
        let owned = self.web.library().unwrap_or_default();
        // O catálogo do Game Pass só aparece depois de conectar a conta.
        let catalog = if self.web.logged_in() { self.web.catalog() } else { vec![] };
        Ok(merge(packages, owned, catalog))
    }

    fn notice(&self) -> Option<String> {
        self.web.status().message
    }
}

fn game_id(pfn: &str) -> String {
    format!("xbox:{pfn}")
}

fn store_uri(t: &XboxTitle) -> String {
    match &t.product_id {
        Some(id) => format!("ms-windows-store://pdp/?ProductId={id}"),
        None => format!("ms-windows-store://pdp/?PFN={}", t.pfn),
    }
}

fn is_plain(pfn: &str) -> bool {
    !pfn.is_empty() && pfn.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

/// Junta instalados, biblioteca da conta e catálogo do Game Pass pelo PFN.
pub fn merge(packages: Vec<InstalledPackage>, owned: Vec<XboxTitle>, catalog: Vec<XboxTitle>) -> Vec<Game> {
    let mut games: Vec<Game> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let pass: std::collections::HashSet<&str> = catalog.iter().map(|t| t.pfn.as_str()).collect();

    for p in packages.into_iter().filter(|p| is_plain(&p.pfn)) {
        index.insert(p.pfn.clone(), games.len());
        games.push(Game {
            id: game_id(&p.pfn),
            connector: "xbox".into(),
            source_label: "Xbox".into(),
            title: p.title,
            installed: true,
            size_bytes: None,
            last_played: None,
            playtime_minutes: None,
            subscription: None,
            art: Art::default(),
            launch: LaunchSpec::Uri { uri: format!("shell:AppsFolder\\{}!{}", p.family, p.app_id) },
        });
    }

    for t in owned.into_iter().chain(catalog.iter().cloned()) {
        if !is_plain(&t.pfn) {
            continue;
        }
        match index.get(&t.pfn) {
            Some(&i) => {
                let g = &mut games[i];
                g.last_played = g.last_played.or(t.last_played);
                g.playtime_minutes = g.playtime_minutes.or(t.playtime_minutes);
                g.size_bytes = g.size_bytes.or(t.size_bytes);
                fill_art(&mut g.art, t.art);
                // o nome da loja é o oficial; o da pasta pode ser abreviado
                if !t.name.is_empty() {
                    g.title = t.name;
                }
            }
            None => {
                if t.name.is_empty() {
                    continue;
                }
                index.insert(t.pfn.clone(), games.len());
                games.push(Game {
                    id: game_id(&t.pfn),
                    connector: "xbox".into(),
                    source_label: "Xbox".into(),
                    launch: LaunchSpec::Uri { uri: store_uri(&t) },
                    title: t.name,
                    installed: false,
                    size_bytes: t.size_bytes,
                    last_played: t.last_played,
                    playtime_minutes: t.playtime_minutes,
                    subscription: None,
                    art: t.art,
                });
            }
        }
    }

    for g in &mut games {
        if pass.contains(g.id.trim_start_matches("xbox:")) {
            g.subscription = Some(GAME_PASS.into());
        }
    }
    games
}

fn fill_art(a: &mut Art, b: Art) {
    a.portrait = a.portrait.take().or(b.portrait);
    a.landscape = a.landscape.take().or(b.landscape);
    a.hero = a.hero.take().or(b.hero);
    a.logo = a.logo.take().or(b.logo);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn title(pfn: &str, name: &str) -> XboxTitle {
        XboxTitle { pfn: pfn.into(), name: name.into(), ..Default::default() }
    }

    fn pkg(pfn: &str, title: &str) -> InstalledPackage {
        InstalledPackage {
            pfn: pfn.to_lowercase(),
            family: pfn.into(),
            app_id: "Game".into(),
            title: title.into(),
            dir: PathBuf::new(),
        }
    }

    #[test]
    fn merges_installed_owned_and_catalog_by_pfn() {
        let installed = vec![pkg("Studio.Halo_abc", "Halo")];
        let owned = vec![XboxTitle { last_played: Some(100), playtime_minutes: Some(90), ..title("studio.halo_abc", "Halo Infinite") }];
        let catalog = vec![
            XboxTitle { size_bytes: Some(5), ..title("studio.halo_abc", "Halo Infinite") },
            XboxTitle { product_id: Some("9NXYZ".into()), ..title("studio.forza_abc", "Forza") },
            title("bad pfn!", "Inválido"),
        ];
        let games = merge(installed, owned, catalog);
        assert_eq!(games.len(), 2);
        let halo = games.iter().find(|g| g.id == "xbox:studio.halo_abc").unwrap();
        assert!(halo.installed);
        assert_eq!(halo.title, "Halo Infinite");
        assert_eq!(halo.playtime_minutes, Some(90));
        assert_eq!(halo.size_bytes, Some(5));
        assert_eq!(halo.subscription.as_deref(), Some("Game Pass"));
        assert_eq!(halo.launch, LaunchSpec::Uri { uri: "shell:AppsFolder\\Studio.Halo_abc!Game".into() });
        let forza = games.iter().find(|g| g.id == "xbox:studio.forza_abc").unwrap();
        assert!(!forza.installed);
        assert_eq!(forza.launch, LaunchSpec::Uri { uri: "ms-windows-store://pdp/?ProductId=9NXYZ".into() });
    }

    #[test]
    fn owned_without_product_id_opens_store_by_pfn() {
        let games = merge(vec![], vec![title("a.b_c", "X")], vec![]);
        assert_eq!(games[0].launch, LaunchSpec::Uri { uri: "ms-windows-store://pdp/?PFN=a.b_c".into() });
        assert_eq!(games[0].subscription, None);
    }

    #[test]
    fn install_progress_follows_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("XboxGames");
        fs::create_dir_all(root.join("Halo Infinite")).unwrap();
        fs::write(root.join("Halo Infinite").join("a.bin"), vec![0u8; 500]).unwrap();
        let c = XboxConnector { web: XboxWeb::new(tmp.path()), roots: Some(vec![root.clone()]) };
        let p = c.install_progress("studio.halo_abc", "Halo Infinite", 1000);
        assert!(p.started && !p.installed);
        assert_eq!((p.bytes_done, p.bytes_total), (500, 1000));
        assert!(!c.install_progress("x_y", "Outro", 10).started);

        let content = root.join("Halo Infinite").join("Content");
        fs::create_dir_all(&content).unwrap();
        fs::write(
            content.join("appxmanifest.xml"),
            r#"<Package><Identity Name="Studio.Halo" Publisher="CN=X"/><Applications><Application Id="Game"/></Applications></Package>"#,
        )
        .unwrap();
        let pfn = installed::scan(&[root]).remove(0).pfn;
        assert!(c.install_progress(&pfn, "Halo Infinite", 1000).installed);
    }

    #[test]
    fn scan_is_empty_outside_windows_without_roots() {
        let tmp = tempfile::tempdir().unwrap();
        let c = XboxConnector::new(tmp.path());
        if !cfg!(windows) {
            assert!(c.scan().unwrap().is_empty());
        }
    }
}
