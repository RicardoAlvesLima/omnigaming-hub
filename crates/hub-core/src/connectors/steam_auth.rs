// SPDX-License-Identifier: GPL-3.0-or-later

//! Login na Steam por QR code (o mesmo fluxo do app de celular), sem chave de API.
//!
//! Atenção: a API de login (`IAuthenticationService`) não é documentada pela Valve. Os campos
//! abaixo vêm do `steammessages_auth.proto` do SteamKit e do node-steam-session. Se a Steam mudar,
//! os erros mostram o EResult devolvido, para ajustar sem adivinhar.

use std::time::Duration;

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;

use crate::pb;

const BASE: &str = "https://api.steampowered.com/IAuthenticationService";
/// EAuthTokenPlatformType.k_EAuthTokenPlatformType_MobileApp
const PLATFORM_MOBILE: u64 = 3;
const OS_ANDROID_UNKNOWN: i64 = -500;
const GAMING_DEVICE_TYPE: u64 = 528;
const DEVICE_NAME: &str = "OmniGaming Hub";

#[derive(Debug, Clone)]
pub struct QrChallenge {
    pub client_id: u64,
    pub request_id: Vec<u8>,
    pub url: String,
    pub interval_secs: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Poll {
    Waiting { scanned: bool, new_url: Option<String> },
    Done { refresh_token: String, account_name: String },
}

fn eresult_text(code: i32) -> String {
    let what = match code {
        2 => "falha genérica",
        8 => "parâmetros inválidos (o formato do pedido pode ter mudado)",
        15 => "acesso negado",
        16 => "tempo esgotado",
        20 => "serviço da Steam indisponível",
        27 => "o código expirou",
        29 => "pedido duplicado",
        84 => "muitas tentativas, tente em alguns minutos",
        _ => "recusado",
    };
    format!("A Steam respondeu EResult {code}: {what}.")
}

fn call(method: &str, body: &[u8]) -> Result<Vec<u8>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .build()
        .into();
    let input = STANDARD.encode(body);
    let mut resp = agent
        .post(format!("{BASE}/{method}/v1/"))
        // O login por QR de celular é o único que ainda entrega tokens renováveis.
        .header("User-Agent", "okhttp/3.12.12")
        .header("Cookie", "mobileClient=android; mobileClientVersion=777777 3.0.0")
        .send_form([("input_protobuf_encoded", input.as_str())])
        .map_err(|e| format!("Sem conexão com a Steam ({e})."))?;
    let status = resp.status().as_u16();
    let eresult = resp.headers().get("x-eresult").and_then(|v| v.to_str().ok()).and_then(|s| s.parse::<i32>().ok());
    let bytes = resp.body_mut().read_to_vec().map_err(|e| e.to_string())?;
    match (status, eresult) {
        (_, Some(e)) if e != 1 => Err(eresult_text(e)),
        (200, _) => Ok(bytes),
        (429, _) => Err("A Steam limitou as tentativas. Espere alguns minutos.".into()),
        (s, _) => Err(format!("A Steam respondeu HTTP {s} em {method}.")),
    }
}

pub fn begin_qr() -> Result<QrChallenge, String> {
    let mut details = Vec::new();
    pb::put_str(&mut details, 1, DEVICE_NAME);
    pb::put_varint(&mut details, 2, PLATFORM_MOBILE);
    pb::put_varint(&mut details, 3, OS_ANDROID_UNKNOWN as u64);
    pb::put_varint(&mut details, 4, GAMING_DEVICE_TYPE);
    let body = begin_request(&details);
    let out = call("BeginAuthSessionViaQR", &body)?;
    let f = pb::parse(&out)?;
    Ok(QrChallenge {
        client_id: pb::get_varint(&f, 1).ok_or("A Steam não devolveu o código do login.")?,
        url: pb::get_str(&f, 2).ok_or("A Steam não devolveu o QR code.")?,
        request_id: pb::get_bytes(&f, 3).map(<[u8]>::to_vec).ok_or("A Steam não devolveu o identificador do login.")?,
        interval_secs: pb::get_f32(&f, 4).filter(|i| *i > 0.0).unwrap_or(5.0),
    })
}

fn begin_request(details: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    pb::put_str(&mut body, 1, DEVICE_NAME);
    pb::put_varint(&mut body, 2, PLATFORM_MOBILE);
    pb::put_bytes(&mut body, 3, details);
    pb::put_str(&mut body, 4, "Mobile");
    body
}

pub fn poll_qr(c: &mut QrChallenge) -> Result<Poll, String> {
    let mut body = Vec::new();
    pb::put_varint(&mut body, 1, c.client_id);
    pb::put_bytes(&mut body, 2, &c.request_id);
    let out = call("PollAuthSessionStatus", &body)?;
    parse_poll(&out, c)
}

fn parse_poll(out: &[u8], c: &mut QrChallenge) -> Result<Poll, String> {
    let f = pb::parse(out)?;
    if let Some(id) = pb::get_varint(&f, 1).filter(|i| *i != 0) {
        c.client_id = id;
    }
    let refresh = pb::get_str(&f, 3).unwrap_or_default();
    if !refresh.is_empty() {
        return Ok(Poll::Done { refresh_token: refresh, account_name: pb::get_str(&f, 6).unwrap_or_default() });
    }
    let new_url = pb::get_str(&f, 2).filter(|u| !u.is_empty());
    if let Some(u) = &new_url {
        c.url = u.clone();
    }
    Ok(Poll::Waiting { scanned: pb::get_varint(&f, 5).unwrap_or(0) != 0, new_url })
}

/// Troca o token de renovação por um token de acesso (vale por poucas horas).
pub fn access_token(refresh_token: &str, steam_id: u64) -> Result<String, String> {
    let mut body = Vec::new();
    pb::put_str(&mut body, 1, refresh_token);
    pb::put_fixed64(&mut body, 2, steam_id);
    let out = call("GenerateAccessTokenForApp", &body)?;
    let f = pb::parse(&out)?;
    pb::get_str(&f, 1).filter(|t| !t.is_empty()).ok_or_else(|| "A Steam não devolveu o token de acesso.".into())
}

/// Lê os dados (sem verificar assinatura) de um JWT da Steam: `sub` é o SteamID.
pub fn jwt_claims(token: &str) -> Option<serde_json::Value> {
    let payload = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn steam_id_from_token(token: &str) -> Option<String> {
    jwt_claims(token)?.get("sub")?.as_str().map(str::to_string)
}

pub fn qr_svg(url: &str) -> String {
    use qrcode::render::svg;
    qrcode::QrCode::new(url.as_bytes())
        .map(|c| {
            c.render::<svg::Color>()
                .min_dimensions(260, 260)
                .quiet_zone(true)
                .dark_color(svg::Color("#000000"))
                .light_color(svg::Color("#ffffff"))
                .build()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn challenge() -> QrChallenge {
        QrChallenge { client_id: 1, request_id: vec![9], url: "antiga".into(), interval_secs: 5.0 }
    }

    #[test]
    fn begin_request_has_the_fields_steam_expects() {
        let mut d = Vec::new();
        pb::put_str(&mut d, 1, "x");
        let req = begin_request(&d);
        let f = pb::parse(&req).unwrap();
        assert_eq!(pb::get_str(&f, 1).as_deref(), Some(DEVICE_NAME));
        assert_eq!(pb::get_varint(&f, 2), Some(PLATFORM_MOBILE));
        assert!(pb::get_bytes(&f, 3).is_some());
        assert_eq!(pb::get_str(&f, 4).as_deref(), Some("Mobile"));
    }

    #[test]
    fn poll_waiting_scanned_and_done() {
        let mut c = challenge();
        let mut waiting = Vec::new();
        pb::put_varint(&mut waiting, 1, 77);
        pb::put_str(&mut waiting, 2, "https://s.team/q/1/77");
        pb::put_varint(&mut waiting, 5, 1);
        let r = parse_poll(&waiting, &mut c).unwrap();
        assert_eq!(r, Poll::Waiting { scanned: true, new_url: Some("https://s.team/q/1/77".into()) });
        assert_eq!((c.client_id, c.url.as_str()), (77, "https://s.team/q/1/77"));

        let mut done = Vec::new();
        pb::put_str(&mut done, 3, "refresh.jwt");
        pb::put_str(&mut done, 6, "ricardo");
        assert_eq!(
            parse_poll(&done, &mut c).unwrap(),
            Poll::Done { refresh_token: "refresh.jwt".into(), account_name: "ricardo".into() }
        );
        assert_eq!(parse_poll(&[], &mut c).unwrap(), Poll::Waiting { scanned: false, new_url: None });
    }

    #[test]
    fn reads_steam_id_from_jwt() {
        let payload = URL_SAFE_NO_PAD.encode(br#"{"sub":"76561198000000001","aud":["mobile"]}"#);
        let token = format!("eyJhbGciOiJFZERTQSJ9.{payload}.assinatura");
        assert_eq!(steam_id_from_token(&token).as_deref(), Some("76561198000000001"));
        assert_eq!(steam_id_from_token("lixo"), None);
    }

    #[test]
    fn qr_is_a_valid_svg() {
        let svg = qr_svg("https://s.team/q/1/77");
        assert!(svg.contains("<svg") && svg.len() > 500);
    }
}
