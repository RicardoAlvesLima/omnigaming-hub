// SPDX-License-Identifier: GPL-3.0-or-later
// Espelha hub-core/src/model.rs e library.rs.

export interface Art {
  portrait?: string | null;
  landscape?: string | null;
  hero?: string | null;
  logo?: string | null;
}

export interface LibInfo { path: string; freeBytes?: number | null }

export interface InstallProgress { started: boolean; installed: boolean; bytes_done: number; bytes_total: number; message?: string | null; error?: string | null }

export interface Game {
  id: string;
  connector: string;
  sourceLabel: string;
  title: string;
  installed: boolean;
  sizeBytes?: number | null;
  lastPlayed?: number | null;
  playtimeMinutes?: number | null;
  subscription?: string | null;
  art: Art;
}

export interface ConnectorStatus {
  id: string;
  label: string;
  ok: boolean;
  supported: boolean;
  platforms: ("windows" | "linux" | "macos")[];
  games: number;
  message?: string | null;
}

export interface Snapshot {
  games: Game[];
  connectors: ConnectorStatus[];
}

export interface NewShortcut {
  title: string;
  exe: string;
  args: string[];
  workingDir?: string | null;
  art?: Art;
}

// Espelha hub-input (service.rs, profile.rs, backend/mod.rs).
export interface InputProfile { id: string; name: string; description: string }
export interface PadInfo { id: number; name: string; family: "xbox" | "playstation" | "nintendo" | "generic"; selected: boolean }
export interface Check { ok: boolean; message: string }
export interface InputStatus {
  running: boolean;
  pads: PadInfo[];
  profile: string;
  availability: { virtualPad: Check; keyboardMouse: Check };
  pressed: string[];
  state: { lx: number; ly: number; rx: number; ry: number; lt: number; rt: number };
  error?: string | null;
}

// Espelha hub-core/src/connectors/steam_web.rs
export interface SteamAccount { steamId: string; name: string; mostRecent: boolean }
export interface SteamWebStatus { hasKey: boolean; loggedIn: boolean; accountName?: string | null; steamId?: string | null; accounts: SteamAccount[]; owned: number; message?: string | null }
export interface QrStart { svg: string; intervalMs: number }
export interface QrPoll { state: "waiting" | "done"; scanned: boolean; svg?: string | null; account?: string | null }

// Espelha hub-core/src/connectors/xbox_web.rs
export interface XboxStatus { loggedIn: boolean; gamertag?: string | null; owned: number; catalog: number; message?: string | null }
export interface DeviceStart { userCode: string; url: string; svg: string; intervalMs: number }
export interface DevicePoll { state: "waiting" | "done"; gamertag?: string | null }
