// SPDX-License-Identifier: GPL-3.0-or-later
// Espelha hub-core/src/model.rs e library.rs.

export interface Art {
  portrait?: string | null;
  landscape?: string | null;
  hero?: string | null;
  logo?: string | null;
}

export interface Game {
  id: string;
  connector: string;
  sourceLabel: string;
  title: string;
  installed: boolean;
  sizeBytes?: number | null;
  lastPlayed?: number | null;
  playtimeMinutes?: number | null;
  art: Art;
}

export interface ConnectorStatus {
  id: string;
  label: string;
  ok: boolean;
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
