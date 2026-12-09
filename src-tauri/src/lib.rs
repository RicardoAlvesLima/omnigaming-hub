// OmniGaming Hub
// Copyright (C) 2026 Ricardo Alves Lima
// SPDX-License-Identifier: GPL-3.0-or-later

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use hub_core::connectors::shortcuts::{NewShortcut, Shortcut, ShortcutsConnector};
use hub_core::connectors::steam::SteamConnector;
use hub_core::connectors::steamcmd::{CmdState, SteamCmd};
use hub_core::connectors::steam_web::{QrPoll, QrStart, WebStatus};
use hub_core::connectors::xbox::XboxConnector;
use hub_core::connectors::xbox_web::{DevicePollOut, DeviceStart, XboxStatus};
use hub_core::library::Snapshot;
use hub_core::{launch, Library};
use hub_input::service::{InputService, Status as InputStatus};
use hub_input::{builtin_profiles, Profile};
use tauri::{AppHandle, Emitter, Manager, State};

struct Hub {
    library: Arc<Library>,
    steam: Arc<SteamConnector>,
    xbox: Arc<XboxConnector>,
    cmd: SteamCmd,
    shortcuts: Arc<ShortcutsConnector>,
    config_dir: PathBuf,
    input: InputService,
}

/// Lê de novo todos os conectores e devolve jogos + situação de cada conector.
#[tauri::command]
async fn library_refresh(hub: State<'_, Hub>) -> Result<Snapshot, String> {
    // A biblioteca completa da Steam vai à internet: fora da thread da interface.
    let lib = hub.library.clone();
    tauri::async_runtime::spawn_blocking(move || lib.refresh()).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn steam_web_status(hub: State<'_, Hub>) -> Option<WebStatus> {
    hub.steam.web_status()
}

#[tauri::command]
async fn steam_qr_start(hub: State<'_, Hub>) -> Result<QrStart, String> {
    let steam = hub.steam.clone();
    tauri::async_runtime::spawn_blocking(move || steam.web().ok_or("Steam não disponível".to_string())?.qr_start())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn steam_qr_poll(hub: State<'_, Hub>) -> Result<QrPoll, String> {
    let steam = hub.steam.clone();
    tauri::async_runtime::spawn_blocking(move || steam.web().ok_or("Steam não disponível".to_string())?.qr_poll())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn steam_qr_cancel(hub: State<'_, Hub>) {
    if let Some(w) = hub.steam.web() {
        w.qr_cancel();
    }
}

#[tauri::command]
fn steam_logout(hub: State<'_, Hub>) {
    if let Some(w) = hub.steam.web() {
        w.logout();
    }
}

#[tauri::command]
fn steam_web_configure(hub: State<'_, Hub>, api_key: Option<String>, steam_id: Option<String>) -> Result<(), String> {
    hub.steam.web().ok_or("Steam não disponível")?.configure(api_key, steam_id)
}

#[tauri::command]
fn xbox_status(hub: State<'_, Hub>) -> XboxStatus {
    hub.xbox.web().status()
}

#[tauri::command]
async fn xbox_login_start(hub: State<'_, Hub>) -> Result<DeviceStart, String> {
    let xbox = hub.xbox.clone();
    tauri::async_runtime::spawn_blocking(move || xbox.web().device_start()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn xbox_login_poll(hub: State<'_, Hub>) -> Result<DevicePollOut, String> {
    let xbox = hub.xbox.clone();
    tauri::async_runtime::spawn_blocking(move || xbox.web().device_poll()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn xbox_login_cancel(hub: State<'_, Hub>) {
    hub.xbox.web().device_cancel();
}

#[tauri::command]
fn xbox_logout(hub: State<'_, Hub>) {
    hub.xbox.web().logout();
}

#[tauri::command]
async fn game_launch(hub: State<'_, Hub>, id: String) -> Result<(), String> {
    let game = hub.library.find(&id).ok_or_else(|| format!("jogo não encontrado: {id}"))?;
    launch::launch(&game.launch).map_err(|e| e.to_string())?;
    if let Some(sid) = id.strip_prefix("shortcut:") {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let _ = hub.shortcuts.touch(sid, now);
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LibInfo {
    path: String,
    free_bytes: Option<u64>,
}

#[tauri::command]
fn steam_libraries(hub: State<'_, Hub>) -> Vec<LibInfo> {
    hub.steam
        .libraries()
        .iter()
        .map(|p| LibInfo { path: p.to_string_lossy().to_string(), free_bytes: fs4::available_space(p).ok() })
        .collect()
}

/// Instala um jogo da Steam. Com `library`, usa o SteamCMD nessa pasta (precisa da conta
/// conectada); sem ela, pede à Steam (que mostra o seletor de pasta dela).
#[tauri::command]
fn game_install(
    hub: State<'_, Hub>,
    id: String,
    library: Option<String>,
    password: Option<String>,
) -> Result<(), String> {
    if id.starts_with("xbox:") {
        // A instalação é feita pelo app Xbox/Loja: o Hub abre a página do jogo.
        let game = hub.library.find(&id).ok_or_else(|| format!("jogo não encontrado: {id}"))?;
        return launch::launch(&game.launch).map_err(|e| e.to_string());
    }
    let appid = id.strip_prefix("steam:").ok_or("só jogos da Steam ou do Xbox")?;
    if let Some(lib) = library {
        let lib = std::path::PathBuf::from(lib);
        if !hub.steam.libraries().contains(&lib) {
            return Err("pasta que a Steam não conhece".into());
        }
        let account = hub
            .steam
            .web_status()
            .and_then(|w| w.account_name)
            .ok_or("conecte sua conta Steam (QR code) para escolher a pasta")?;
        hub.cmd.clear(appid);
        return hub.cmd.install(appid, &account, &lib, password.filter(|p| !p.is_empty()));
    }
    if hub.steam.install(appid).is_ok() {
        return Ok(());
    }
    let game = hub.library.find(&id).ok_or_else(|| format!("jogo não encontrado: {id}"))?;
    launch::launch(&game.launch).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct InstallInfo {
    #[serde(flatten)]
    progress: hub_core::connectors::steam::InstallProgress,
    message: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn game_install_progress(hub: State<'_, Hub>, id: String) -> Option<InstallInfo> {
    if let Some(pfn) = id.strip_prefix("xbox:") {
        let game = hub.library.find(&id)?;
        let progress = hub.xbox.install_progress(pfn, &game.title, game.size_bytes.unwrap_or(0));
        return Some(InstallInfo { progress, message: None, error: None });
    }
    let appid = id.strip_prefix("steam:")?;
    let progress = hub.steam.install_progress(appid);
    let (message, error) = match hub.cmd.status(appid) {
        Some(CmdState::Running(m)) => (Some(m), None),
        Some(CmdState::Failed(e)) => (None, Some(e)),
        None => (None, None),
    };
    Some(InstallInfo { progress, message, error })
}

#[tauri::command]
async fn shortcut_add(hub: State<'_, Hub>, shortcut: NewShortcut) -> Result<Shortcut, String> {
    hub.shortcuts.add(shortcut).map_err(|e| e.to_string())
}

#[tauri::command]
async fn shortcut_remove(hub: State<'_, Hub>, id: String) -> Result<bool, String> {
    hub.shortcuts.remove(&id).map_err(|e| e.to_string())
}

/// Preferências da interface (tema, layout, cor) guardadas como JSON livre.
#[tauri::command]
async fn settings_load(hub: State<'_, Hub>) -> Result<serde_json::Value, String> {
    match std::fs::read_to_string(hub.config_dir.join("settings.json")) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| e.to_string()),
        Err(_) => Ok(serde_json::json!({})),
    }
}

#[tauri::command]
async fn settings_save(hub: State<'_, Hub>, settings: serde_json::Value) -> Result<(), String> {
    std::fs::create_dir_all(&hub.config_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(hub.config_dir.join("settings.json"), text).map_err(|e| e.to_string())
}

// ---------- controles ----------

#[tauri::command]
fn input_profiles() -> Vec<Profile> {
    builtin_profiles()
}

#[tauri::command]
fn input_status(hub: State<'_, Hub>) -> InputStatus {
    hub.input.status()
}

#[tauri::command]
fn input_set_profile(hub: State<'_, Hub>, id: String) -> Result<(), String> {
    let p = builtin_profiles().into_iter().find(|p| p.id == id).ok_or_else(|| format!("perfil desconhecido: {id}"))?;
    hub.input.set_profile(p);
    Ok(())
}

#[tauri::command]
fn input_select_pad(hub: State<'_, Hub>, id: u32) {
    hub.input.select_pad(id);
}

#[tauri::command]
fn input_recheck(hub: State<'_, Hub>) {
    hub.input.recheck();
}

/// Traz o Hub para a frente quando o jogador segura o botão Xbox/PS durante um jogo.
fn bring_to_front(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        // O Windows não deixa um app em segundo plano roubar o foco; "sempre no topo"
        // por um instante resolve sem deixar a janela presa por cima.
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
        let _ = w.set_always_on_top(false);
    }
    let _ = app.emit("return-to-hub", ());
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&config_dir)?;
            let (library, steam, xbox, shortcuts) = Library::with_defaults(&config_dir);

            // Só as pastas de arte da Steam ficam visíveis para a interface.
            let scope = app.asset_protocol_scope();
            for dir in steam.art_dirs() {
                let _ = scope.allow_directory(&dir, true);
            }
            let handle = app.handle().clone();
            let input = InputService::start(move || {
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || bring_to_front(&h));
            });
            app.manage(Hub { library: Arc::new(library), cmd: SteamCmd::new(&config_dir), steam, xbox, shortcuts, config_dir, input });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library_refresh,
            game_launch,
            steam_libraries,
            game_install,
            game_install_progress,
            shortcut_add,
            shortcut_remove,
            settings_load,
            settings_save,
            input_profiles,
            input_status,
            input_set_profile,
            input_select_pad,
            input_recheck,
            steam_web_status,
            steam_web_configure,
            steam_qr_start,
            steam_qr_poll,
            steam_qr_cancel,
            steam_logout,
            xbox_status,
            xbox_login_start,
            xbox_login_poll,
            xbox_login_cancel,
            xbox_logout
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o OmniGaming Hub");
}
