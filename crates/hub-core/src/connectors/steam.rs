// SPDX-License-Identifier: GPL-3.0-or-later

//! Conector Steam: lê os arquivos locais do cliente, sem rede e sem chave de API.
//!
//! - `steamapps/libraryfolders.vdf` lista as pastas de biblioteca;
//! - cada `appmanifest_<appid>.acf` descreve um jogo instalado;
//! - `userdata/<conta>/config/localconfig.vdf` tem último acesso e tempo jogado;
//! - `appcache/librarycache` guarda capas e artes já baixadas pelo cliente.

use std::fs;
use std::path::{Path, PathBuf};

use crate::connector::{Connector, ConnectorError};
use crate::model::{Art, Game, LaunchSpec};
use crate::vdf::{self, Value};

const CDN: &str = "https://shared.steamstatic.com/store_item_assets/steam/apps";
/// Ferramentas que a Steam instala como "apps" mas não são jogos.
const NOT_GAMES: &[&str] = &["228980", "1070560", "1391110", "1628350", "1493710"];
const NOT_GAME_PREFIXES: &[&str] = &["Proton", "Steam Linux Runtime", "Steamworks Common"];

pub struct SteamConnector {
    root: Option<PathBuf>,
}

impl SteamConnector {
    /// Procura a instalação da Steam no lugar padrão deste sistema.
    pub fn detect() -> Self {
        Self { root: find_steam_root() }
    }

    /// Usa uma pasta da Steam específica (testes, instalações portáteis).
    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self { root: Some(root.into()) }
    }

    pub fn root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    /// Pastas que guardam artes locais, para liberar no protocolo de assets do app.
    pub fn art_dirs(&self) -> Vec<PathBuf> {
        self.root.iter().map(|r| r.join("appcache").join("librarycache")).collect()
    }

    fn library_folders(&self, root: &Path) -> Vec<PathBuf> {
        let mut out = vec![root.to_path_buf()];
        for candidate in [
            root.join("steamapps").join("libraryfolders.vdf"),
            root.join("config").join("libraryfolders.vdf"),
        ] {
            let Ok(text) = fs::read_to_string(&candidate) else { continue };
            let Ok(v) = vdf::parse(&text) else { continue };
            let Some(list) = v.get_path(&["libraryfolders"]).and_then(Value::as_obj) else { continue };
            for entry in list.values() {
                // formato novo: { "path" "D:\\SteamLibrary" ... }; antigo: "1" "D:\\SteamLibrary"
                let path = match entry {
                    Value::Obj(o) => o.get("path").and_then(Value::as_str),
                    Value::Str(s) => Some(s.as_str()),
                };
                if let Some(p) = path {
                    let p = PathBuf::from(p);
                    if !out.iter().any(|x| same_path(x, &p)) {
                        out.push(p);
                    }
                }
            }
            break;
        }
        out
    }
}

impl Connector for SteamConnector {
    fn id(&self) -> &'static str {
        "steam"
    }

    fn label(&self) -> &'static str {
        "Steam"
    }

    fn scan(&self) -> Result<Vec<Game>, ConnectorError> {
        let root = self
            .root
            .as_deref()
            .filter(|r| r.is_dir())
            .ok_or_else(|| ConnectorError::NotFound("Steam".into()))?;
        let activity = read_activity(root);
        let mut games = Vec::new();

        for lib in self.library_folders(root) {
            let Ok(entries) = fs::read_dir(lib.join("steamapps")) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) {
                    continue;
                }
                let Ok(text) = fs::read_to_string(entry.path()) else { continue };
                let Ok(v) = vdf::parse(&text) else { continue };
                let Some(app) = v.get_path(&["AppState"]) else { continue };
                let field = |k: &str| app.get_path(&[k]).and_then(Value::as_str);
                let (Some(appid), Some(title)) = (field("appid"), field("name")) else { continue };
                if NOT_GAMES.contains(&appid) || NOT_GAME_PREFIXES.iter().any(|p| title.starts_with(p)) {
                    continue;
                }
                if games.iter().any(|g: &Game| g.id == format!("steam:{appid}")) {
                    continue;
                }
                // StateFlags 4 = totalmente instalado
                let installed = field("StateFlags")
                    .and_then(|s| s.parse::<u32>().ok())
                    .map(|f| f & 4 != 0)
                    .unwrap_or(true);
                let act = activity.get(appid);
                let last_played = act
                    .and_then(|a| a.0)
                    .or_else(|| field("LastPlayed").and_then(|s| s.parse().ok()))
                    .filter(|t| *t > 0);

                games.push(Game {
                    id: format!("steam:{appid}"),
                    connector: "steam".into(),
                    source_label: "Steam".into(),
                    title: title.to_string(),
                    installed,
                    size_bytes: field("SizeOnDisk").and_then(|s| s.parse().ok()),
                    last_played,
                    playtime_minutes: act.and_then(|a| a.1),
                    art: art_for(root, appid),
                    launch: LaunchSpec::Uri { uri: format!("steam://rungameid/{appid}") },
                });
            }
        }
        Ok(games)
    }
}

/// appid -> (último acesso, minutos jogados), da conta usada mais recentemente.
fn read_activity(root: &Path) -> std::collections::HashMap<String, (Option<i64>, Option<u64>)> {
    let mut out = std::collections::HashMap::new();
    let Ok(users) = fs::read_dir(root.join("userdata")) else { return out };
    let newest = users
        .flatten()
        .map(|u| u.path().join("config").join("localconfig.vdf"))
        .filter_map(|p| Some((fs::metadata(&p).ok()?.modified().ok()?, p)))
        .max_by_key(|(t, _)| *t);
    let Some((_, path)) = newest else { return out };
    let Ok(text) = fs::read_to_string(path) else { return out };
    let Ok(v) = vdf::parse(&text) else { return out };
    let Some(apps) = v
        .get_path(&["UserLocalConfigStore", "Software", "Valve", "Steam", "apps"])
        .and_then(Value::as_obj)
    else {
        return out;
    };
    for (appid, data) in apps {
        let num = |k: &str| data.get_path(&[k]).and_then(Value::as_str).map(str::to_owned);
        out.insert(
            appid.clone(),
            (
                num("LastPlayed").and_then(|s| s.parse().ok()),
                num("Playtime").and_then(|s| s.parse().ok()),
            ),
        );
    }
    out
}

fn art_for(root: &Path, appid: &str) -> Art {
    let cache = root.join("appcache").join("librarycache");
    let pick = |file: &str| -> Option<String> {
        // Cliente antigo: <appid>_<arquivo>. Cliente novo: <appid>/<arquivo> ou <appid>/<hash>/<arquivo>.
        let flat = cache.join(format!("{appid}_{file}"));
        if flat.is_file() {
            return Some(flat.to_string_lossy().into_owned());
        }
        let dir = cache.join(appid);
        if dir.join(file).is_file() {
            return Some(dir.join(file).to_string_lossy().into_owned());
        }
        fs::read_dir(&dir).ok()?.flatten().find_map(|e| {
            let p = e.path().join(file);
            p.is_file().then(|| p.to_string_lossy().into_owned())
        })
    };
    let local_or_cdn = |file: &str| Some(pick(file).unwrap_or_else(|| format!("{CDN}/{appid}/{file}")));
    Art {
        portrait: local_or_cdn("library_600x900.jpg"),
        landscape: local_or_cdn("header.jpg"),
        hero: local_or_cdn("library_hero.jpg"),
        logo: local_or_cdn("logo.png"),
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| p.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase();
    norm(a) == norm(b)
}

#[cfg(windows)]
fn find_steam_root() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    let from_reg = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam")
        .and_then(|k| k.get_value::<String, _>("SteamPath"))
        .or_else(|_| {
            RegKey::predef(HKEY_LOCAL_MACHINE)
                .open_subkey(r"SOFTWARE\WOW6432Node\Valve\Steam")
                .and_then(|k| k.get_value::<String, _>("InstallPath"))
        })
        .ok()
        .map(PathBuf::from);
    from_reg
        .into_iter()
        .chain([PathBuf::from(r"C:\Program Files (x86)\Steam")])
        .find(|p| p.is_dir())
}

#[cfg(target_os = "linux")]
fn find_steam_root() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    linux_candidates(&home).into_iter().find(|p| p.join("steamapps").is_dir())
}

/// Lugares onde a Steam fica no Linux, do mais comum ao menos comum.
#[cfg(any(target_os = "linux", test))]
fn linux_candidates(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join(".local/share/Steam"),                                 // pacote nativo
        home.join(".steam/steam"),                                       // link simbólico clássico
        home.join(".steam/debian-installation"),                         // Debian/Ubuntu
        home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"), // Flatpak
        home.join("snap/steam/common/.local/share/Steam"),               // Snap
    ]
}

#[cfg(target_os = "macos")]
fn find_steam_root() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    Some(home.join("Library/Application Support/Steam")).filter(|p| p.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn scans_two_libraries_with_activity_and_art() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Steam");
        let lib2 = tmp.path().join("SteamLibrary");
        write(
            &root.join("steamapps/libraryfolders.vdf"),
            &format!(
                "\"libraryfolders\" {{ \"0\" {{ \"path\" \"{}\" }} \"1\" {{ \"path\" \"{}\" }} }}",
                root.display().to_string().replace('\\', "\\\\"),
                lib2.display().to_string().replace('\\', "\\\\")
            ),
        );
        write(
            &root.join("steamapps/appmanifest_1145360.acf"),
            r#""AppState" { "appid" "1145360" "name" "Hades II" "StateFlags" "4" "SizeOnDisk" "1000" }"#,
        );
        write(
            &lib2.join("steamapps/appmanifest_2379780.acf"),
            r#""AppState" { "appid" "2379780" "name" "Balatro" "StateFlags" "4" "LastPlayed" "1700000000" }"#,
        );
        write(
            &lib2.join("steamapps/appmanifest_228980.acf"),
            r#""AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" "StateFlags" "4" }"#,
        );
        write(
            &root.join("userdata/123/config/localconfig.vdf"),
            r#""UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" {
                "1145360" { "LastPlayed" "1765000000" "Playtime" "3240" } } } } } }"#,
        );
        write(&root.join("appcache/librarycache/1145360/abc/library_600x900.jpg"), "img");

        let mut games = SteamConnector::at(&root).scan().unwrap();
        games.sort_by(|a, b| a.title.cmp(&b.title));
        assert_eq!(games.len(), 2, "ferramentas da Steam devem ser ignoradas");

        let (balatro, hades) = (&games[0], &games[1]);
        assert_eq!(hades.id, "steam:1145360");
        assert_eq!(hades.last_played, Some(1765000000));
        assert_eq!(hades.playtime_minutes, Some(3240));
        assert_eq!(hades.size_bytes, Some(1000));
        assert!(hades.art.portrait.as_deref().unwrap().ends_with("library_600x900.jpg"));
        assert!(!hades.art.portrait.as_deref().unwrap().starts_with("https"));
        assert!(hades.art.hero.as_deref().unwrap().starts_with("https://"));
        assert_eq!(hades.launch, LaunchSpec::Uri { uri: "steam://rungameid/1145360".into() });

        assert_eq!(balatro.last_played, Some(1700000000));
    }

    #[test]
    fn linux_candidates_include_flatpak_and_snap() {
        let c = linux_candidates(Path::new("/home/r"));
        assert!(c.iter().any(|p| p.ends_with("com.valvesoftware.Steam/.local/share/Steam")));
        assert!(c.iter().any(|p| p.starts_with("/home/r/snap")));
    }

    #[test]
    fn missing_steam_is_not_found() {
        let err = SteamConnector::at("/caminho/que/nao/existe").scan().unwrap_err();
        assert!(matches!(err, ConnectorError::NotFound(_)));
    }
}
