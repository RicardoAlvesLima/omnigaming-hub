// SPDX-License-Identifier: GPL-3.0-or-later

//! Biblioteca Xbox da conta e catálogo do Game Pass, pelas APIs web da Microsoft.
//!
//! - Biblioteca, último acesso e horas: `titlehub` e `userstats` do Xbox Live (como o Playnite).
//! - Catálogo do Game Pass de PC: listas públicas `catalog.gamepass.com` + detalhes (nome, capas,
//!   tamanho, PFN) em `displaycatalog.mp.microsoft.com`. Não precisa de login.
//!
//! Nenhuma dessas APIs é documentada para terceiros: os erros dizem o HTTP recebido, para ajustar
//! sem adivinhar. As respostas ficam em cache para o Hub funcionar offline.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::Art;

use super::steam_auth::qr_svg;
use super::xbox_auth::{self, DeviceCode, DevicePoll, XboxSession};

/// Lista "PC Game Pass" do catálogo público (identificador usado pelo site do Game Pass).
const PC_GAME_PASS_LIST: &str = "fdd9e2a7-0fee-49f6-ad69-4354098401ff";
const CATALOG_MAX_AGE_SECS: i64 = 24 * 3600;

/// Um jogo de PC da conta ou do catálogo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct XboxTitle {
    /// Nome de família do pacote, minúsculo. Chave para casar com o instalado.
    pub pfn: String,
    pub product_id: Option<String>,
    pub name: String,
    pub last_played: Option<i64>,
    pub playtime_minutes: Option<u64>,
    pub size_bytes: Option<u64>,
    pub art: Art,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XboxConfig {
    /// App Microsoft usado no login. Vazio = padrão.
    pub client_id: Option<String>,
    /// Mercado do catálogo (ex.: BR) e idioma (ex.: pt-BR).
    pub market: Option<String>,
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthState {
    refresh_token: String,
    xuid: String,
    gamertag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct CatalogCache {
    fetched_at: i64,
    items: Vec<XboxTitle>,
}

/// Início do login: o código aparece na TV e o QR leva ao mesmo endereço, já preenchido.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStart {
    pub user_code: String,
    pub url: String,
    pub svg: String,
    pub interval_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollOut {
    /// "waiting" ou "done"
    pub state: &'static str,
    pub gamertag: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XboxStatus {
    pub logged_in: bool,
    pub gamertag: Option<String>,
    pub owned: usize,
    pub catalog: usize,
    pub message: Option<String>,
}

pub struct XboxWeb {
    config: XboxConfig,
    auth_path: PathBuf,
    library_path: PathBuf,
    catalog_path: PathBuf,
    auth: RwLock<Option<AuthState>>,
    device: Mutex<Option<DeviceCode>>,
    session: Mutex<Option<(XboxSession, i64)>>,
    last: RwLock<(usize, usize, Option<String>)>,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .build()
        .into()
}

fn get(url: &str, headers: &[(&str, &str)]) -> Result<(u16, String), String> {
    let mut req = agent().get(url);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    xbox_auth::read(req.call().map_err(|e| format!("Sem conexão com a Microsoft ({e})."))?)
}

fn post(url: &str, body: &Value, headers: &[(&str, &str)]) -> Result<(u16, String), String> {
    let text = body.to_string();
    let mut req = agent().post(url).header("Content-Type", "application/json");
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    xbox_auth::read(req.send(text.as_str()).map_err(|e| format!("Sem conexão com a Microsoft ({e})."))?)
}

// ---------- análise das respostas (puras, testadas) ----------

/// Data ISO 8601 ("2024-05-01T12:34:56.1234567Z") em segundos Unix.
pub fn parse_iso(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') {
        return None;
    }
    let n = |a: usize, z: usize| s.get(a..z)?.parse::<i64>().ok();
    let (y, m, d, h, mi, se) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // dias desde 1970 (algoritmo de Howard Hinnant)
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + h * 3600 + mi * 60 + se).filter(|t| *t > 0)
}

fn https(url: &str) -> String {
    if let Some(rest) = url.strip_prefix("//") {
        format!("https://{rest}")
    } else if let Some(rest) = url.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        url.to_string()
    }
}

/// Escolhe as artes (retrato, horizontal, destaque, logo) entre (tipo, url, largura).
pub fn pick_art(images: &[(String, String, u64)]) -> Art {
    let best = |kinds: &[&str]| -> Option<String> {
        kinds.iter().find_map(|k| {
            images
                .iter()
                .filter(|(p, u, _)| p.eq_ignore_ascii_case(k) && !u.is_empty())
                .max_by_key(|(_, _, w)| *w)
                .map(|(_, u, _)| https(u))
        })
    };
    Art {
        portrait: best(&["Poster", "BoxArt"]),
        landscape: best(&["SuperHeroArt", "TitledHeroArt", "BrandedKeyArt", "Hero"]),
        hero: best(&["SuperHeroArt", "TitledHeroArt", "BrandedKeyArt"]),
        logo: best(&["Logo"]),
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct HubResp {
    titles: Vec<HubTitle>,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct HubTitle {
    title_id: String,
    pfn: Option<String>,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    devices: Vec<String>,
    display_image: Option<String>,
    product_id: Option<String>,
    images: Vec<HubImage>,
    title_history: Option<HubHistory>,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct HubImage {
    url: String,
    #[serde(rename = "type")]
    kind: String,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct HubHistory {
    last_time_played: Option<String>,
}

/// Jogos de PC do histórico do titlehub, com o título numérico para buscar as horas depois.
pub fn parse_titlehub(json: &str) -> Result<Vec<(String, XboxTitle)>, String> {
    let r: HubResp = serde_json::from_str(json).map_err(|e| format!("resposta inesperada do Xbox Live: {e}"))?;
    Ok(r.titles
        .into_iter()
        .filter(|t| t.kind == "Game" && t.devices.iter().any(|d| d == "PC" || d == "Win32"))
        .filter_map(|t| {
            let pfn = t.pfn.filter(|p| !p.is_empty())?.to_lowercase();
            let mut imgs: Vec<(String, String, u64)> = t.images.into_iter().map(|i| (i.kind, i.url, 0)).collect();
            if let Some(d) = t.display_image {
                imgs.push(("BrandedKeyArt".into(), d, 0));
            }
            Some((
                t.title_id,
                XboxTitle {
                    pfn,
                    product_id: t.product_id.filter(|p| !p.is_empty()),
                    name: t.name,
                    last_played: t.title_history.and_then(|h| h.last_time_played).and_then(|s| parse_iso(&s)),
                    playtime_minutes: None,
                    size_bytes: None,
                    art: pick_art(&imgs),
                },
            ))
        })
        .collect())
}

/// `titleid -> minutos` da resposta do userstats.
pub fn parse_minutes(json: &str) -> Vec<(String, u64)> {
    let Ok(v) = serde_json::from_str::<Value>(json) else { return vec![] };
    let mut out = vec![];
    for coll in v.get("statlistscollection").and_then(Value::as_array).into_iter().flatten() {
        for s in coll.get("stats").and_then(Value::as_array).into_iter().flatten() {
            let id = s.get("titleid").or_else(|| s.get("titleId")).and_then(Value::as_str);
            let val = s.get("value").and_then(|x| x.as_u64().or_else(|| x.as_str().and_then(|t| t.parse().ok())));
            if let (Some(id), Some(val)) = (id, val) {
                out.push((id.to_string(), val));
            }
        }
    }
    out
}

/// Ids de produto da lista do Game Pass (o primeiro item é o cabeçalho, sem `id`).
pub fn parse_sigl(json: &str) -> Vec<String> {
    serde_json::from_str::<Vec<Value>>(json)
        .unwrap_or_default()
        .iter()
        .filter_map(|v| v.get("id").and_then(Value::as_str).map(str::to_string))
        .collect()
}

/// Jogos do `displaycatalog`. Só entram os que têm PFN (pacote instalável no PC).
pub fn parse_display_catalog(json: &str) -> Result<Vec<XboxTitle>, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("resposta inesperada do catálogo: {e}"))?;
    let mut out = vec![];
    for p in v.get("Products").and_then(Value::as_array).into_iter().flatten() {
        let Some(loc) = p.pointer("/LocalizedProperties/0") else { continue };
        let name = loc.get("ProductTitle").and_then(Value::as_str).unwrap_or("");
        let pkgs = p.pointer("/DisplaySkuAvailabilities/0/Sku/Properties/Packages").and_then(Value::as_array);
        let pkg = pkgs.and_then(|a| a.iter().find(|k| k.get("PackageFamilyName").and_then(Value::as_str).is_some()));
        let Some(pfn) = pkg.and_then(|k| k.get("PackageFamilyName")).and_then(Value::as_str) else { continue };
        if name.is_empty() {
            continue;
        }
        let imgs: Vec<(String, String, u64)> = loc
            .get("Images")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|i| {
                Some((
                    i.get("ImagePurpose")?.as_str()?.to_string(),
                    i.get("Uri")?.as_str()?.to_string(),
                    i.get("Width").and_then(Value::as_u64).unwrap_or(0),
                ))
            })
            .collect();
        out.push(XboxTitle {
            pfn: pfn.to_lowercase(),
            product_id: p.get("ProductId").and_then(Value::as_str).map(str::to_string),
            name: name.to_string(),
            last_played: None,
            playtime_minutes: None,
            size_bytes: pkg.and_then(|k| k.get("MaxDownloadSizeInBytes")).and_then(Value::as_u64).filter(|s| *s > 0),
            art: pick_art(&imgs),
        });
    }
    Ok(out)
}

// ---------- estado e rede ----------

impl XboxWeb {
    pub fn new(config_dir: &Path) -> Self {
        let config = fs::read_to_string(config_dir.join("xbox.json"))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let auth_path = config_dir.join("xbox-login.json");
        let auth = fs::read_to_string(&auth_path).ok().and_then(|t| serde_json::from_str(&t).ok());
        Self {
            config,
            auth_path,
            library_path: config_dir.join("xbox-library-cache.json"),
            catalog_path: config_dir.join("xbox-catalog-cache.json"),
            auth: RwLock::new(auth),
            device: Mutex::new(None),
            session: Mutex::new(None),
            last: RwLock::new((0, 0, None)),
        }
    }

    fn client_id(&self) -> &str {
        self.config.client_id.as_deref().filter(|c| !c.is_empty()).unwrap_or(xbox_auth::DEFAULT_CLIENT_ID)
    }

    pub fn logged_in(&self) -> bool {
        self.auth.read().unwrap().is_some()
    }

    pub fn status(&self) -> XboxStatus {
        let (owned, catalog, message) = self.last.read().unwrap().clone();
        let auth = self.auth.read().unwrap().clone();
        XboxStatus {
            logged_in: auth.is_some(),
            gamertag: auth.map(|a| a.gamertag).filter(|g| !g.is_empty()),
            owned,
            catalog,
            message,
        }
    }

    pub fn device_start(&self) -> Result<DeviceStart, String> {
        if !cfg!(windows) {
            return Err("O Xbox só funciona no Windows por enquanto.".into());
        }
        let c = xbox_auth::begin_device(self.client_id())?;
        let url = xbox_auth::link_with_code(&c);
        let out = DeviceStart {
            user_code: c.user_code.clone(),
            svg: qr_svg(&url),
            url: c.verification_uri.clone(),
            interval_ms: c.interval_secs * 1000,
        };
        *self.device.lock().unwrap() = Some(c);
        Ok(out)
    }

    pub fn device_poll(&self) -> Result<DevicePollOut, String> {
        let mut guard = self.device.lock().unwrap();
        let code = guard.as_ref().ok_or("Nenhum login em andamento.")?;
        match xbox_auth::poll_device(self.client_id(), code).inspect_err(|_| *guard = None)? {
            DevicePoll::Pending => Ok(DevicePollOut { state: "waiting", gamertag: None }),
            DevicePoll::Done { access_token, refresh_token } => {
                *guard = None;
                let session = xbox_auth::session_from_access(&access_token)?;
                let state = AuthState {
                    refresh_token,
                    xuid: session.xuid.clone(),
                    gamertag: session.gamertag.clone(),
                };
                write_private(&self.auth_path, &serde_json::to_string_pretty(&state).unwrap()).map_err(|e| e.to_string())?;
                let tag = Some(session.gamertag.clone()).filter(|g| !g.is_empty());
                *self.session.lock().unwrap() = Some((session, now()));
                *self.auth.write().unwrap() = Some(state);
                Ok(DevicePollOut { state: "done", gamertag: tag })
            }
        }
    }

    pub fn device_cancel(&self) {
        *self.device.lock().unwrap() = None;
    }

    pub fn logout(&self) {
        *self.auth.write().unwrap() = None;
        *self.session.lock().unwrap() = None;
        let _ = fs::remove_file(&self.auth_path);
        let _ = fs::remove_file(&self.library_path);
    }

    /// Credencial do Xbox Live, renovada quando passa de 50 minutos.
    fn session(&self) -> Result<XboxSession, String> {
        if let Some((s, at)) = self.session.lock().unwrap().as_ref() {
            if now() - at < 50 * 60 {
                return Ok(s.clone());
            }
        }
        let saved = self.auth.read().unwrap().clone().ok_or("Conta Xbox não conectada.")?;
        let (access, new_refresh) = xbox_auth::refresh(self.client_id(), &saved.refresh_token)?;
        let session = xbox_auth::session_from_access(&access)?;
        let state = AuthState { refresh_token: new_refresh, ..saved };
        let _ = write_private(&self.auth_path, &serde_json::to_string_pretty(&state).unwrap());
        *self.auth.write().unwrap() = Some(state);
        *self.session.lock().unwrap() = Some((session.clone(), now()));
        Ok(session)
    }

    /// Jogos de PC da conta (com horas). Em falha de rede usa o cache. `None` sem login.
    pub fn library(&self) -> Option<Vec<XboxTitle>> {
        if !self.logged_in() {
            return None;
        }
        let (games, msg) = match self.session().and_then(|s| fetch_library(&s)) {
            Ok(g) => {
                let _ = fs::write(&self.library_path, serde_json::to_string(&g).unwrap_or_default());
                (g, None)
            }
            Err(e) => {
                let cached: Vec<XboxTitle> =
                    fs::read_to_string(&self.library_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                let note = if cached.is_empty() { e } else { format!("{e} Mostrando a última lista salva.") };
                (cached, Some(note))
            }
        };
        let mut last = self.last.write().unwrap();
        last.0 = games.len();
        last.2 = msg;
        Some(games)
    }

    /// Catálogo do Game Pass de PC, com cache de 24 horas.
    pub fn catalog(&self) -> Vec<XboxTitle> {
        let cached: CatalogCache =
            fs::read_to_string(&self.catalog_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        if !cached.items.is_empty() && now() - cached.fetched_at < CATALOG_MAX_AGE_SECS {
            self.last.write().unwrap().1 = cached.items.len();
            return cached.items;
        }
        let market = self.config.market.as_deref().unwrap_or("BR");
        let lang = self.config.language.as_deref().unwrap_or("pt-BR");
        match fetch_catalog(market, lang) {
            Ok(items) if !items.is_empty() => {
                let c = CatalogCache { fetched_at: now(), items };
                let _ = fs::write(&self.catalog_path, serde_json::to_string(&c).unwrap_or_default());
                self.last.write().unwrap().1 = c.items.len();
                c.items
            }
            other => {
                let mut last = self.last.write().unwrap();
                if last.2.is_none() {
                    last.2 = Some(match other {
                        Err(e) => format!("Catálogo do Game Pass: {e}"),
                        _ => "O catálogo do Game Pass veio vazio.".into(),
                    });
                }
                last.1 = cached.items.len();
                cached.items
            }
        }
    }
}

fn fetch_library(s: &XboxSession) -> Result<Vec<XboxTitle>, String> {
    let auth = s.header();
    let url = format!(
        "https://titlehub.xboxlive.com/users/xuid({})/titles/titlehistory/decoration/detail,image,scid,productId",
        s.xuid
    );
    let (status, body) = get(&url, &[("Authorization", &auth), ("x-xbl-contract-version", "2"), ("Accept-Language", "pt-BR")])?;
    match status {
        200 => {}
        401 | 403 => return Err("O Xbox Live recusou a sessão. Saia e entre de novo na conta Xbox.".into()),
        429 => return Err("O Xbox Live limitou as consultas. Tente de novo em alguns minutos.".into()),
        s => return Err(format!("O Xbox Live respondeu HTTP {s} no titlehub.")),
    }
    let mut titles = parse_titlehub(&body)?;
    // As horas vêm de outra API; se falhar, a biblioteca continua sem elas.
    for chunk in titles.chunks_mut(40) {
        let stats: Vec<Value> = chunk.iter().map(|(id, _)| serde_json::json!({"name": "MinutesPlayed", "titleId": id})).collect();
        let req = serde_json::json!({"arrangebyfield": "xuid", "xuids": [s.xuid], "stats": stats});
        let Ok((200, text)) = post(
            "https://userstats.xboxlive.com/batch",
            &req,
            &[("Authorization", &auth), ("x-xbl-contract-version", "2")],
        ) else {
            break;
        };
        for (id, minutes) in parse_minutes(&text) {
            if let Some((_, t)) = chunk.iter_mut().find(|(tid, _)| *tid == id) {
                t.playtime_minutes = Some(minutes).filter(|m| *m > 0);
            }
        }
    }
    Ok(titles.into_iter().map(|(_, t)| t).collect())
}

fn fetch_catalog(market: &str, lang: &str) -> Result<Vec<XboxTitle>, String> {
    let url = format!("https://catalog.gamepass.com/sigls/v2?id={PC_GAME_PASS_LIST}&language={lang}&market={market}");
    let (status, body) = get(&url, &[])?;
    if status != 200 {
        return Err(format!("o Game Pass respondeu HTTP {status}."));
    }
    let ids = parse_sigl(&body);
    let mut out = vec![];
    let mut failed = None;
    for chunk in ids.chunks(20) {
        let url = format!(
            "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds={}&market={market}&languages={lang}&MS-CV=DGU1mcuYo0WMMp%2BF.1",
            chunk.join(",")
        );
        match get(&url, &[]) {
            Ok((200, text)) => out.extend(parse_display_catalog(&text)?),
            Ok((s, _)) => failed = Some(format!("a loja respondeu HTTP {s}.")),
            Err(e) => failed = Some(e),
        }
        if failed.is_some() && out.is_empty() {
            break;
        }
    }
    match (out.is_empty(), failed) {
        (true, Some(e)) => Err(e),
        _ => Ok(out),
    }
}

/// Arquivo só do usuário (0600 no Linux/Mac; no Windows fica na pasta de perfil dele).
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)?.write_all(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_iso_dates() {
        assert_eq!(parse_iso("2024-05-01T12:34:56.1234567Z"), Some(1714566896));
        assert_eq!(parse_iso("1970-01-01T00:00:00Z"), None, "zero = nunca jogou");
        assert_eq!(parse_iso("lixo"), None);
    }

    #[test]
    fn titlehub_keeps_pc_games_with_pfn() {
        let json = r#"{"titles":[
          {"titleId":"1","pfn":"Microsoft.Forza_abc","name":"Forza","type":"Game","devices":["PC","XboxOne"],
           "displayImage":"http://store-images.s-microsoft.com/a.png",
           "images":[{"url":"http://x/poster.png","type":"Poster"},{"url":"http://x/logo.png","type":"Logo"}],
           "titleHistory":{"lastTimePlayed":"2024-05-01T12:34:56Z"}},
          {"titleId":"2","pfn":"Console.Only_x","name":"Console","type":"Game","devices":["XboxOne"]},
          {"titleId":"3","name":"Sem pfn","type":"Game","devices":["PC"]},
          {"titleId":"4","pfn":"App_x","name":"App","type":"App","devices":["PC"]}]}"#;
        let t = parse_titlehub(json).unwrap();
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].0, "1");
        let g = &t[0].1;
        assert_eq!(g.pfn, "microsoft.forza_abc");
        assert_eq!(g.last_played, Some(1714566896));
        assert_eq!(g.art.portrait.as_deref(), Some("https://x/poster.png"));
        assert_eq!(g.art.landscape.as_deref(), Some("https://store-images.s-microsoft.com/a.png"));
        assert_eq!(g.art.logo.as_deref(), Some("https://x/logo.png"));
    }

    #[test]
    fn minutes_from_userstats() {
        let json = r#"{"statlistscollection":[{"stats":[
            {"name":"MinutesPlayed","titleid":"1","value":125},
            {"name":"MinutesPlayed","titleid":"2","value":"30"},
            {"name":"MinutesPlayed","titleid":"3"}]}]}"#;
        assert_eq!(parse_minutes(json), vec![("1".to_string(), 125), ("2".to_string(), 30)]);
    }

    #[test]
    fn catalog_lists_and_details() {
        assert_eq!(parse_sigl(r#"[{"siglId":"x","title":"PC"},{"id":"9AAA"},{"id":"9BBB"}]"#), ["9AAA", "9BBB"]);
        let json = r#"{"Products":[
          {"ProductId":"9AAA","LocalizedProperties":[{"ProductTitle":"Halo","Images":[
              {"ImagePurpose":"Poster","Uri":"//img/p-small.png","Width":300},
              {"ImagePurpose":"Poster","Uri":"//img/p-big.png","Width":720},
              {"ImagePurpose":"SuperHeroArt","Uri":"//img/h.png","Width":1920}]}],
           "DisplaySkuAvailabilities":[{"Sku":{"Properties":{"Packages":[
              {"PackageFamilyName":"Microsoft.Halo_8wekyb3d8bbwe","MaxDownloadSizeInBytes":53687091200}]}}}]},
          {"ProductId":"9BBB","LocalizedProperties":[{"ProductTitle":"App sem pacote"}]}]}"#;
        let c = parse_display_catalog(json).unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].pfn, "microsoft.halo_8wekyb3d8bbwe");
        assert_eq!(c[0].size_bytes, Some(53687091200));
        assert_eq!(c[0].art.portrait.as_deref(), Some("https://img/p-big.png"));
        assert_eq!(c[0].art.hero.as_deref(), Some("https://img/h.png"));
    }

    #[test]
    fn status_and_logout_follow_saved_login() {
        let tmp = tempfile::tempdir().unwrap();
        let st = AuthState { refresh_token: "r".into(), xuid: "2533".into(), gamertag: "Ricardo".into() };
        write_private(&tmp.path().join("xbox-login.json"), &serde_json::to_string(&st).unwrap()).unwrap();
        let w = XboxWeb::new(tmp.path());
        assert_eq!(w.status().gamertag.as_deref(), Some("Ricardo"));
        assert!(w.logged_in());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(tmp.path().join("xbox-login.json")).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0, "token só legível pelo dono");
        }
        w.logout();
        assert!(!XboxWeb::new(tmp.path()).logged_in());
        assert!(w.device_poll().is_err(), "sem login em andamento");
    }
}
