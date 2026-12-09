// SPDX-License-Identifier: GPL-3.0-or-later

//! Login na conta Microsoft/Xbox por código de dispositivo (o mesmo fluxo de TVs e consoles).
//!
//! Cadeia: código de dispositivo -> token Microsoft -> token Xbox Live (XBL) -> token XSTS.
//! O XSTS vai no cabeçalho `Authorization: XBL3.0 x=<uhs>;<token>` das APIs do Xbox Live
//! (titlehub, userstats), as mesmas que o Playnite usa.
//!
//! Atenção: estas APIs não são documentadas para launchers de terceiros. O `client_id` padrão é
//! o de um app público da Microsoft usado por bibliotecas abertas (xal-rs, xbox-webapi). Pode ser
//! trocado em `xbox.json` (`clientId`) por um app registrado no Azure com o escopo `XboxLive.signin`.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const DEFAULT_CLIENT_ID: &str = "388ea51c-0b25-4029-aae2-17df49d23905";
const SCOPE: &str = "service::user.auth.xboxlive.com::MBI_SSL";
const DEVICE_URL: &str = "https://login.live.com/oauth20_connect.srf";
const TOKEN_URL: &str = "https://login.live.com/oauth20_token.srf";
const XBL_URL: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_URL: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";

#[derive(Debug, Clone)]
pub struct DeviceCode {
    pub user_code: String,
    pub device_code: String,
    pub verification_uri: String,
    pub interval_secs: u64,
    pub expires_in: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum DevicePoll {
    Pending,
    Done { access_token: String, refresh_token: String },
}

/// Credencial para as APIs do Xbox Live.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct XboxSession {
    pub token: String,
    pub uhs: String,
    pub xuid: String,
    pub gamertag: String,
}

impl XboxSession {
    pub fn header(&self) -> String {
        format!("XBL3.0 x={};{}", self.uhs, self.token)
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .build()
        .into()
}

/// Resposta como (HTTP, corpo).
pub(crate) fn read(mut resp: ureq::http::Response<ureq::Body>) -> Result<(u16, String), String> {
    let status = resp.status().as_u16();
    let body = resp.body_mut().read_to_string().map_err(|e| e.to_string())?;
    Ok((status, body))
}

fn net(e: ureq::Error) -> String {
    format!("Sem conexão com a Microsoft ({e}).")
}

fn post_form(url: &str, form: &[(&str, &str)]) -> Result<(u16, String), String> {
    read(agent().post(url).send_form(form.iter().copied()).map_err(net)?)
}

fn post_json(url: &str, body: &Value) -> Result<(u16, String), String> {
    let text = body.to_string();
    read(
        agent()
            .post(url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("x-xbl-contract-version", "1")
            .send(text.as_str())
            .map_err(net)?,
    )
}

// ---------- código de dispositivo ----------

pub fn begin_device(client_id: &str) -> Result<DeviceCode, String> {
    let (status, body) = post_form(
        DEVICE_URL,
        &[("client_id", client_id), ("scope", SCOPE), ("response_type", "device_code")],
    )?;
    parse_device_code(status, &body)
}

pub fn parse_device_code(status: u16, body: &str) -> Result<DeviceCode, String> {
    let v: Value = serde_json::from_str(body).map_err(|_| format!("A Microsoft respondeu HTTP {status} sem JSON."))?;
    if status != 200 {
        return Err(oauth_error(&v, status));
    }
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    Ok(DeviceCode {
        user_code: s("user_code").ok_or("A Microsoft não devolveu o código de login.")?,
        device_code: s("device_code").ok_or("A Microsoft não devolveu o identificador do login.")?,
        verification_uri: s("verification_uri").unwrap_or_else(|| "https://www.microsoft.com/link".into()),
        interval_secs: v.get("interval").and_then(Value::as_u64).unwrap_or(5).clamp(2, 15),
        expires_in: v.get("expires_in").and_then(Value::as_u64).unwrap_or(900),
    })
}

pub fn poll_device(client_id: &str, code: &DeviceCode) -> Result<DevicePoll, String> {
    let (status, body) = post_form(
        TOKEN_URL,
        &[
            ("client_id", client_id),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("device_code", &code.device_code),
        ],
    )?;
    parse_device_poll(status, &body)
}

pub fn parse_device_poll(status: u16, body: &str) -> Result<DevicePoll, String> {
    let v: Value = serde_json::from_str(body).map_err(|_| format!("A Microsoft respondeu HTTP {status} sem JSON."))?;
    if status == 200 {
        return tokens(&v).map(|(a, r)| DevicePoll::Done { access_token: a, refresh_token: r });
    }
    match v.get("error").and_then(Value::as_str) {
        Some("authorization_pending") | Some("slow_down") => Ok(DevicePoll::Pending),
        _ => Err(oauth_error(&v, status)),
    }
}

fn tokens(v: &Value) -> Result<(String, String), String> {
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    Ok((
        s("access_token").ok_or("A Microsoft não devolveu o token de acesso.")?,
        s("refresh_token").ok_or("A Microsoft não devolveu o token de renovação.")?,
    ))
}

fn oauth_error(v: &Value, status: u16) -> String {
    match v.get("error").and_then(Value::as_str) {
        Some("expired_token") | Some("authorization_declined") | Some("bad_verification_code") => {
            "O código expirou ou foi recusado. Gere outro.".into()
        }
        Some("invalid_grant") => "A sessão expirou. Entre de novo na conta Xbox.".into(),
        Some("unauthorized_client") | Some("invalid_client") => {
            "A Microsoft não aceitou o aplicativo do login (client id). Veja o campo clientId em xbox.json.".into()
        }
        Some(e) => format!("A Microsoft recusou o login ({e})."),
        None => format!("A Microsoft respondeu HTTP {status}."),
    }
}

/// Renova o token Microsoft. Devolve (token de acesso, novo token de renovação).
pub fn refresh(client_id: &str, refresh_token: &str) -> Result<(String, String), String> {
    let (status, body) = post_form(
        TOKEN_URL,
        &[
            ("client_id", client_id),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("scope", SCOPE),
        ],
    )?;
    let v: Value = serde_json::from_str(&body).map_err(|_| format!("A Microsoft respondeu HTTP {status} sem JSON."))?;
    if status != 200 {
        return Err(oauth_error(&v, status));
    }
    tokens(&v)
}

// ---------- Xbox Live ----------

/// Token do usuário no Xbox Live a partir do token Microsoft.
pub fn xbl_user_token(access_token: &str) -> Result<String, String> {
    let mut last = String::new();
    // Tokens do escopo MBI_SSL usam o prefixo "t="; apps do Azure usam "d=". Tenta os dois.
    for prefix in ["t=", "d="] {
        let body = json!({
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT",
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("{prefix}{access_token}"),
            }
        });
        let (status, text) = post_json(XBL_URL, &body)?;
        match parse_xbl(status, &text) {
            Ok(t) => return Ok(t),
            Err(e) => last = e,
        }
    }
    Err(last)
}

pub fn parse_xbl(status: u16, body: &str) -> Result<String, String> {
    if status != 200 {
        return Err(format!("O Xbox Live recusou o login (HTTP {status})."));
    }
    let v: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    v.get("Token").and_then(Value::as_str).map(str::to_string).ok_or_else(|| "O Xbox Live não devolveu o token.".into())
}

pub fn xsts(user_token: &str) -> Result<XboxSession, String> {
    let body = json!({
        "RelyingParty": "http://xboxlive.com",
        "TokenType": "JWT",
        "Properties": { "UserTokens": [user_token], "SandboxId": "RETAIL" }
    });
    let (status, text) = post_json(XSTS_URL, &body)?;
    parse_xsts(status, &text)
}

pub fn parse_xsts(status: u16, body: &str) -> Result<XboxSession, String> {
    let v: Value = serde_json::from_str(body).map_err(|_| format!("O Xbox Live respondeu HTTP {status}."))?;
    if status != 200 {
        return Err(match v.get("XErr").and_then(Value::as_u64) {
            Some(2148916233) => "Esta conta Microsoft ainda não tem perfil Xbox. Crie um em xbox.com e tente de novo.".into(),
            Some(2148916235) => "O Xbox não está disponível no país desta conta.".into(),
            Some(2148916227) => "Esta conta Xbox está suspensa.".into(),
            Some(2148916238) => "Conta de criança: um adulto da família precisa autorizar o acesso.".into(),
            _ => format!("O Xbox Live recusou a autorização (HTTP {status})."),
        });
    }
    let token = v.get("Token").and_then(Value::as_str).ok_or("O Xbox Live não devolveu o token.")?;
    let claim = v.pointer("/DisplayClaims/xui/0").ok_or("O Xbox Live não devolveu os dados da conta.")?;
    let f = |k: &str| claim.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let (uhs, xuid) = (f("uhs"), f("xid"));
    if uhs.is_empty() || xuid.is_empty() {
        return Err("O Xbox Live não devolveu o identificador da conta.".into());
    }
    Ok(XboxSession { token: token.into(), uhs, xuid, gamertag: f("gtg") })
}

/// Do token Microsoft ao XSTS.
pub fn session_from_access(access_token: &str) -> Result<XboxSession, String> {
    xsts(&xbl_user_token(access_token)?)
}

/// Link com o código já preenchido, para virar QR code no celular.
pub fn link_with_code(c: &DeviceCode) -> String {
    format!("{}?otc={}", c.verification_uri.trim_end_matches('/'), c.user_code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_device_code() {
        let c = parse_device_code(
            200,
            r#"{"user_code":"ABCD1234","device_code":"dc","verification_uri":"https://www.microsoft.com/link","interval":5,"expires_in":900}"#,
        )
        .unwrap();
        assert_eq!(c.user_code, "ABCD1234");
        assert_eq!(link_with_code(&c), "https://www.microsoft.com/link?otc=ABCD1234");
        assert!(parse_device_code(400, r#"{"error":"unauthorized_client"}"#).unwrap_err().contains("client id"));
    }

    #[test]
    fn device_poll_states() {
        assert_eq!(parse_device_poll(400, r#"{"error":"authorization_pending"}"#).unwrap(), DevicePoll::Pending);
        assert_eq!(parse_device_poll(400, r#"{"error":"slow_down"}"#).unwrap(), DevicePoll::Pending);
        assert!(parse_device_poll(400, r#"{"error":"expired_token"}"#).unwrap_err().contains("expirou"));
        assert_eq!(
            parse_device_poll(200, r#"{"access_token":"a","refresh_token":"r","expires_in":3600}"#).unwrap(),
            DevicePoll::Done { access_token: "a".into(), refresh_token: "r".into() }
        );
    }

    #[test]
    fn xsts_session_and_header() {
        let s = parse_xsts(
            200,
            r#"{"Token":"tok","DisplayClaims":{"xui":[{"uhs":"123","xid":"2533274800000000","gtg":"Ricardo"}]}}"#,
        )
        .unwrap();
        assert_eq!(s.header(), "XBL3.0 x=123;tok");
        assert_eq!(s.gamertag, "Ricardo");
        assert!(parse_xsts(401, r#"{"XErr":2148916233}"#).unwrap_err().contains("perfil Xbox"));
        assert!(parse_xsts(200, r#"{"Token":"t","DisplayClaims":{"xui":[{}]}}"#).is_err());
        assert_eq!(parse_xbl(200, r#"{"Token":"u"}"#).unwrap(), "u");
        assert!(parse_xbl(400, "").is_err());
    }
}
