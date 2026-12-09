// SPDX-License-Identifier: GPL-3.0-or-later

//! Biblioteca completa da conta Steam (inclusive jogos não instalados), pela Steam Web API.
//!
//! Precisa de uma chave pessoal (https://steamcommunity.com/dev/apikey). O SteamID é lido
//! de `config/loginusers.vdf`. A resposta fica em cache para o Hub funcionar offline.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::vdf::{self, Value};

const API: &str = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/";

/// Um jogo da conta, como a API devolve.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OwnedGame {
    pub appid: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub playtime_forever: u64,
    #[serde(default)]
    pub rtime_last_played: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebConfig {
    pub api_key: Option<String>,
    /// Vazio = usar a conta mais recente do cliente Steam.
    pub steam_id: Option<String>,
}

/// Conta encontrada no cliente Steam deste PC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAccount {
    pub steam_id: String,
    pub name: String,
    pub most_recent: bool,
}

/// O que a interface mostra na tela de conexão.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebStatus {
    pub has_key: bool,
    pub steam_id: Option<String>,
    pub accounts: Vec<LocalAccount>,
    pub owned: usize,
    pub message: Option<String>,
}

pub struct SteamWeb {
    config_path: PathBuf,
    cache_path: PathBuf,
    config: RwLock<WebConfig>,
    last: RwLock<(usize, Option<String>)>,
}

#[derive(Deserialize)]
struct ApiResponse {
    response: ApiInner,
}
#[derive(Deserialize, Default)]
struct ApiInner {
    #[serde(default)]
    games: Option<Vec<OwnedGame>>,
}

/// `None` quando o perfil é privado para esta chave (a API devolve `"response": {}`).
pub fn parse_owned(json: &str) -> Result<Option<Vec<OwnedGame>>, String> {
    let r: ApiResponse = serde_json::from_str(json).map_err(|e| format!("resposta inesperada da Steam: {e}"))?;
    Ok(r.response.games)
}

pub fn valid_key(k: &str) -> bool {
    k.len() == 32 && k.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn valid_steam_id(id: &str) -> bool {
    id.len() == 17 && id.starts_with("765") && id.chars().all(|c| c.is_ascii_digit())
}

pub fn local_accounts(steam_root: &Path) -> Vec<LocalAccount> {
    let Ok(text) = fs::read_to_string(steam_root.join("config").join("loginusers.vdf")) else { return vec![] };
    let Ok(v) = vdf::parse(&text) else { return vec![] };
    let Some(users) = v.get_path(&["users"]).and_then(Value::as_obj) else { return vec![] };
    let mut out: Vec<LocalAccount> = users
        .iter()
        .filter(|(id, _)| valid_steam_id(id))
        .map(|(id, u)| {
            let f = |k: &str| u.get_path(&[k]).and_then(Value::as_str).unwrap_or("").to_string();
            LocalAccount {
                steam_id: id.clone(),
                name: Some(f("PersonaName")).filter(|s| !s.is_empty()).unwrap_or_else(|| f("AccountName")),
                most_recent: f("MostRecent") == "1",
            }
        })
        .collect();
    out.sort_by_key(|a| !a.most_recent);
    out
}

impl SteamWeb {
    pub fn new(config_dir: &Path) -> Self {
        let config_path = config_dir.join("steam.json");
        let config = fs::read_to_string(&config_path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        Self {
            config_path,
            cache_path: config_dir.join("steam-owned-cache.json"),
            config: RwLock::new(config),
            last: RwLock::new((0, None)),
        }
    }

    pub fn configure(&self, api_key: Option<String>, steam_id: Option<String>) -> Result<(), String> {
        // "__keep__" = manter a chave salva (a interface nunca recebe a chave de volta)
        let api_key = match api_key.as_deref().map(str::trim) {
            Some("__keep__") => self.config.read().unwrap().api_key.clone(),
            other => other.map(str::to_string).filter(|k| !k.is_empty()),
        };
        let steam_id = steam_id.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
        if let Some(k) = &api_key {
            if !valid_key(k) {
                return Err("A chave da Steam tem 32 letras e números (0-9, A-F).".into());
            }
        }
        if let Some(id) = &steam_id {
            if !valid_steam_id(id) {
                return Err("O SteamID tem 17 dígitos e começa com 765.".into());
            }
        }
        let cfg = WebConfig { api_key, steam_id };
        if let Some(dir) = self.config_path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        fs::write(&self.config_path, serde_json::to_string_pretty(&cfg).unwrap()).map_err(|e| e.to_string())?;
        if cfg.api_key.is_none() {
            let _ = fs::remove_file(&self.cache_path);
        }
        *self.config.write().unwrap() = cfg;
        Ok(())
    }

    fn steam_id(&self, steam_root: Option<&Path>) -> Option<String> {
        self.config.read().unwrap().steam_id.clone().or_else(|| {
            steam_root.and_then(|r| local_accounts(r).into_iter().next()).map(|a| a.steam_id)
        })
    }

    pub fn status(&self, steam_root: Option<&Path>) -> WebStatus {
        let (owned, message) = self.last.read().unwrap().clone();
        WebStatus {
            has_key: self.config.read().unwrap().api_key.is_some(),
            steam_id: self.steam_id(steam_root),
            accounts: steam_root.map(local_accounts).unwrap_or_default(),
            owned,
            message,
        }
    }

    /// Jogos da conta. `None` quando não há chave configurada.
    /// Em falha de rede usa o cache e registra o aviso em `status().message`.
    pub fn owned(&self, steam_root: Option<&Path>) -> Option<Vec<OwnedGame>> {
        let key = self.config.read().unwrap().api_key.clone()?;
        let result = match self.steam_id(steam_root) {
            None => Err("Não achei sua conta Steam neste PC. Informe o SteamID.".to_string()),
            Some(id) => fetch(&key, &id),
        };
        let (games, msg) = match result {
            Ok(games) => {
                let _ = fs::write(&self.cache_path, serde_json::to_string(&games).unwrap_or_default());
                (games, None)
            }
            Err(e) => {
                let cached: Vec<OwnedGame> = fs::read_to_string(&self.cache_path)
                    .ok()
                    .and_then(|t| serde_json::from_str(&t).ok())
                    .unwrap_or_default();
                let note = if cached.is_empty() { e } else { format!("{e} Mostrando a última lista salva.") };
                (cached, Some(note))
            }
        };
        *self.last.write().unwrap() = (games.len(), msg);
        Some(games)
    }
}

fn fetch(key: &str, steam_id: &str) -> Result<Vec<OwnedGame>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .http_status_as_error(false)
        .build()
        .into();
    let mut resp = agent
        .get(API)
        .query("key", key)
        .query("steamid", steam_id)
        .query("include_appinfo", "1")
        .query("include_played_free_games", "1")
        .query("format", "json")
        .call()
        .map_err(|e| format!("Sem conexão com a Steam ({e})."))?;
    match resp.status().as_u16() {
        200 => {}
        401 | 403 => return Err("A Steam recusou a chave. Confira se ela foi copiada inteira.".into()),
        429 => return Err("A Steam limitou as consultas por agora. Tente de novo em alguns minutos.".into()),
        s => return Err(format!("A Steam respondeu com erro {s}.")),
    }
    let body = resp.body_mut().read_to_string().map_err(|e| e.to_string())?;
    parse_owned(&body)?.ok_or_else(|| {
        "A Steam não mostrou os jogos desta conta. Use a chave da própria conta, ou deixe \"Detalhes do jogo\" como público na privacidade do perfil.".into()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_owned_games_and_private_profile() {
        let json = r#"{"response":{"game_count":2,"games":[
            {"appid":620,"name":"Portal 2","playtime_forever":640,"img_icon_url":"x","rtime_last_played":1700000000},
            {"appid":400,"name":"Portal","playtime_forever":0}
        ]}}"#;
        let g = parse_owned(json).unwrap().unwrap();
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].name, "Portal 2");
        assert_eq!(g[1].rtime_last_played, 0);
        assert_eq!(parse_owned(r#"{"response":{}}"#).unwrap(), None);
    }

    #[test]
    fn validates_key_and_id() {
        assert!(valid_key("0123456789ABCDEF0123456789abcdef"));
        assert!(!valid_key("123"));
        assert!(valid_steam_id("76561197960287930"));
        assert!(!valid_steam_id("12345"));
    }

    #[test]
    fn reads_local_accounts_most_recent_first() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("config")).unwrap();
        fs::write(
            tmp.path().join("config/loginusers.vdf"),
            r#""users" {
                "76561197960287930" { "AccountName" "velho" "PersonaName" "Antigo" "MostRecent" "0" }
                "76561198000000001" { "AccountName" "ricardo" "PersonaName" "Ricardo" "MostRecent" "1" }
            }"#,
        )
        .unwrap();
        let a = local_accounts(tmp.path());
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].name, "Ricardo");
        assert!(a[0].most_recent);
    }

    #[test]
    fn configure_rejects_bad_key_and_persists_good_one() {
        let tmp = tempfile::tempdir().unwrap();
        let w = SteamWeb::new(tmp.path());
        assert!(w.configure(Some("errada".into()), None).is_err());
        w.configure(Some("0123456789ABCDEF0123456789ABCDEF".into()), None).unwrap();
        assert!(SteamWeb::new(tmp.path()).status(None).has_key);
        w.configure(Some("__keep__".into()), Some("76561197960287930".into())).unwrap();
        let st = SteamWeb::new(tmp.path()).status(None);
        assert!(st.has_key, "__keep__ mantém a chave");
        assert_eq!(st.steam_id.as_deref(), Some("76561197960287930"));
        w.configure(None, None).unwrap();
        assert!(!SteamWeb::new(tmp.path()).status(None).has_key);
    }
}
