// SPDX-License-Identifier: GPL-3.0-or-later
// Ponte com o núcleo em Rust. Fora do Tauri (npm run dev no navegador) usa dados de demonstração.

import type { DevicePoll, DeviceStart, XboxStatus, LibInfo, Game, InputProfile, InstallProgress, InputStatus, NewShortcut, QrPoll, QrStart, Snapshot, SteamWebStatus } from "./types";
import { mockApi } from "./mock";

export const inTauri = "__TAURI_INTERNALS__" in window;
export const isWindows = /Windows/i.test(navigator.userAgent);

export interface Api {
  refresh(): Promise<Snapshot>;
  launch(id: string): Promise<void>;
  install(id: string, library?: string, password?: string): Promise<void>;
  steamLibraries(): Promise<LibInfo[]>;
  installProgress(id: string): Promise<InstallProgress | null>;
  addShortcut(s: NewShortcut): Promise<void>;
  removeShortcut(id: string): Promise<void>;
  loadSettings(): Promise<Record<string, unknown>>;
  saveSettings(s: Record<string, unknown>): Promise<void>;
  pickExe(): Promise<string | null>;
  imageUrl(pathOrUrl: string): string;
  inputProfiles(): Promise<InputProfile[]>;
  inputStatus(): Promise<InputStatus>;
  inputSetProfile(id: string): Promise<void>;
  inputSelectPad(id: number): Promise<void>;
  inputRecheck(): Promise<void>;
  onReturnToHub(cb: () => void): void;
  steamWebStatus(): Promise<SteamWebStatus | null>;
  steamWebConfigure(apiKey: string | null, steamId: string | null): Promise<void>;
  openUrl(url: string): Promise<void>;
  steamQrStart(): Promise<QrStart>;
  steamQrPoll(): Promise<QrPoll>;
  steamQrCancel(): Promise<void>;
  steamLogout(): Promise<void>;
  xboxStatus(): Promise<XboxStatus | null>;
  xboxLoginStart(): Promise<DeviceStart>;
  xboxLoginPoll(): Promise<DevicePoll>;
  xboxLoginCancel(): Promise<void>;
  xboxLogout(): Promise<void>;
}

async function tauriApi(): Promise<Api> {
  const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { listen } = await import("@tauri-apps/api/event");
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  return {
    refresh: () => invoke<Snapshot>("library_refresh"),
    launch: (id) => invoke("game_launch", { id }),
    install: (id, library, password) => invoke("game_install", { id, library, password }),
    steamLibraries: () => invoke("steam_libraries"),
    installProgress: (id) => invoke("game_install_progress", { id }),
    addShortcut: async (shortcut) => { await invoke("shortcut_add", { shortcut }); },
    removeShortcut: async (id) => { await invoke("shortcut_remove", { id }); },
    loadSettings: () => invoke("settings_load"),
    saveSettings: (settings) => invoke("settings_save", { settings }),
    pickExe: async () => {
      // No Linux executáveis normalmente não têm extensão, então não filtramos.
      const filters = isWindows ? [{ name: "Programas", extensions: ["exe", "bat", "lnk", "url"] }] : [];
      const r = await open({ multiple: false, directory: false, filters });
      return typeof r === "string" ? r : null;
    },
    imageUrl: (p) => (/^https?:/.test(p) ? p : convertFileSrc(p)),
    inputProfiles: () => invoke("input_profiles"),
    inputStatus: () => invoke("input_status"),
    inputSetProfile: (id) => invoke("input_set_profile", { id }),
    inputSelectPad: (id) => invoke("input_select_pad", { id }),
    inputRecheck: () => invoke("input_recheck"),
    onReturnToHub: (cb) => { void listen("return-to-hub", cb); },
    steamWebStatus: () => invoke("steam_web_status"),
    steamWebConfigure: (apiKey, steamId) => invoke("steam_web_configure", { apiKey, steamId }),
    openUrl: (url) => openUrl(url),
    steamQrStart: () => invoke("steam_qr_start"),
    steamQrPoll: () => invoke("steam_qr_poll"),
    steamQrCancel: () => invoke("steam_qr_cancel"),
    steamLogout: () => invoke("steam_logout"),
    xboxStatus: () => invoke("xbox_status"),
    xboxLoginStart: () => invoke("xbox_login_start"),
    xboxLoginPoll: () => invoke("xbox_login_poll"),
    xboxLoginCancel: () => invoke("xbox_login_cancel"),
    xboxLogout: () => invoke("xbox_logout"),
  };
}

export const api: Promise<Api> = inTauri ? tauriApi() : Promise.resolve(mockApi);

export function shortcutLocalId(g: Game): string | null {
  return g.connector === "shortcut" ? g.id.slice("shortcut:".length) : null;
}
