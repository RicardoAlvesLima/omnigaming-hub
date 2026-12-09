// OmniGaming Hub
// Copyright (C) 2026 Ricardo Alves Lima
// SPDX-License-Identifier: GPL-3.0-or-later

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use hub_core::connectors::shortcuts::{NewShortcut, Shortcut, ShortcutsConnector};
use hub_core::library::Snapshot;
use hub_core::{launch, Library};
use tauri::{Manager, State};

struct Hub {
    library: Library,
    shortcuts: Arc<ShortcutsConnector>,
    config_dir: PathBuf,
}

/// Lê de novo todos os conectores e devolve jogos + situação de cada conector.
#[tauri::command]
async fn library_refresh(hub: State<'_, Hub>) -> Result<Snapshot, String> {
    Ok(hub.library.refresh())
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

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&config_dir)?;
            let (library, steam, shortcuts) = Library::with_defaults(&config_dir);

            // Só as pastas de arte da Steam ficam visíveis para a interface.
            let scope = app.asset_protocol_scope();
            for dir in steam.art_dirs() {
                let _ = scope.allow_directory(&dir, true);
            }
            app.manage(Hub { library, shortcuts, config_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library_refresh,
            game_launch,
            shortcut_add,
            shortcut_remove,
            settings_load,
            settings_save
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o OmniGaming Hub");
}
