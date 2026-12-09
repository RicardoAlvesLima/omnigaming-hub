// SPDX-License-Identifier: GPL-3.0-or-later
// Dados de demonstração para rodar a interface no navegador, sem Tauri.

import type { Api } from "./api";
import type { Game, InputStatus, Snapshot, SteamWebStatus, XboxStatus } from "./types";

const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const steam = (appid: number, title: string, lastPlayed?: number, playtime?: number): Game => {
  const cdn = `https://shared.steamstatic.com/store_item_assets/steam/apps/${appid}`;
  return {
    id: `steam:${appid}`, connector: "steam", sourceLabel: "Steam", title, installed: true,
    lastPlayed: lastPlayed ?? null, playtimeMinutes: playtime ?? null,
    art: { portrait: `${cdn}/library_600x900.jpg`, landscape: `${cdn}/header.jpg`, hero: `${cdn}/library_hero.jpg`, logo: `${cdn}/logo.png` },
  };
};

let games: Game[] = [
  steam(1145350, "Hades II", now - 2 * DAY, 3240),
  steam(2379780, "Balatro", now - DAY, 25),
  steam(1086940, "Baldur's Gate 3", now - 7 * DAY, 7920),
  steam(1091500, "Cyberpunk 2077", now - 21 * DAY, 5280),
  steam(292030, "The Witcher 3: Wild Hunt", now - 60 * DAY, 12600),
  steam(367520, "Hollow Knight", now - 90 * DAY, 2460),
  steam(1030300, "Hollow Knight: Silksong"),
  steam(413150, "Stardew Valley", now - 4 * DAY, 980),
  steam(1245620, "ELDEN RING"),
  steam(620, "Portal 2", now - 200 * DAY, 640),
];
let n = 0;
let profile = "off";
let steamKey = false;
let loggedIn = false;
let qrPolls = 0;
let xboxIn = false;
let xboxPolls = 0;
const xbox = (pfn: string, title: string, installed: boolean, pass = true): Game => ({
  id: `xbox:${pfn}`, connector: "xbox", sourceLabel: "Xbox", title, installed, subscription: pass ? "Game Pass" : null,
  lastPlayed: installed ? now - 3 * DAY : null, playtimeMinutes: installed ? 410 : null, art: {},
});
const addXbox = () => {
  games.push(xbox("demo.forza_1", "Forza Horizon 5", true), xbox("demo.halo_1", "Halo Infinite", false), xbox("demo.sea_1", "Sea of Thieves", false), xbox("demo.aoe_1", "Age of Empires IV", false));
};
const addOwned = () => {
  for (const [id, t] of [[1245620, "ELDEN RING NIGHTREIGN"], [1174180, "Red Dead Redemption 2"], [271590, "Grand Theft Auto V"]] as const) {
    const g = steam(id, t);
    g.installed = false;
    games.push(g);
  }
};
const fakeQr = () => {
  let r = "";
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) if ((x * 7 + y * 13 + x * y) % 3 === 0 || (x < 7 && y < 7)) r += `<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25" shape-rendering="crispEdges"><rect width="25" height="25" fill="#fff"/><g fill="#000">${r}</g></svg>`;
};
const PROFILES = [
  { id: "off", name: "Desligado", description: "O jogo recebe o controle como ele é." },
  { id: "xinput", name: "Controle Xbox virtual", description: "Para jogos que só aceitam controle de Xbox (XInput)." },
  { id: "kbm-fps", name: "Teclado e mouse: tiro", description: "Analógico esquerdo = WASD, direito = mouse, gatilhos = cliques." },
  { id: "kbm-point", name: "Teclado e mouse: aponte e clique", description: "Analógico esquerdo = mouse, A = clique, B = botão direito." },
  { id: "kbm-platform", name: "Teclado: plataforma 2D", description: "Direcional e analógico = setas, A = espaço." },
];

const mockInstall: Record<string, number> = {};

export const mockApi: Api = {
  async refresh(): Promise<Snapshot> {
    return {
      games: [...games].sort((a, b) => a.title.localeCompare(b.title)),
      connectors: [
        { id: "steam", label: "Steam", ok: true, supported: true, platforms: ["windows", "linux", "macos"], games: games.filter((g) => g.connector === "steam").length },
        { id: "xbox", label: "Xbox", ok: true, supported: !location.search.includes("os=linux"), platforms: ["windows"], games: games.filter((g) => g.connector === "xbox").length },
        { id: "shortcut", label: "Atalho", ok: true, supported: true, platforms: ["windows", "linux", "macos"], games: games.filter((g) => g.connector === "shortcut").length },
      ],
    };
  },
  async launch(id) {
    const g = games.find((x) => x.id === id);
    if (g) g.lastPlayed = Math.floor(Date.now() / 1000);
  },
  async steamLibraries() { return [{ path: "C:\\Program Files (x86)\\Steam", freeBytes: 120e9 }, { path: "D:\\SteamLibrary", freeBytes: 812e9 }]; },
  async install(id) { mockInstall[id] = 0; },
  async installProgress(id) {
    const t = (mockInstall[id] ?? 0) + 1;
    mockInstall[id] = t;
    const done = t >= 6;
    if (done) { const g = games.find((x) => x.id === id); if (g) g.installed = true; }
    return { started: t > 1, installed: done, bytes_done: Math.min(t, 5) * 2e9, bytes_total: 10e9 };
  },
  async addShortcut(s) {
    games.push({ id: `shortcut:demo${++n}`, connector: "shortcut", sourceLabel: "Atalho", title: s.title, installed: true, art: s.art ?? {} });
  },
  async removeShortcut(id) {
    games = games.filter((g) => g.id !== `shortcut:${id}`);
  },
  async loadSettings() {
    const saved = JSON.parse(localStorage.getItem("hub-settings") ?? "{}");
    // ?first mostra a primeira execução; sem ele, a demonstração já abre pronta.
    return location.search.includes("first") ? saved : { onboarded: true, ...saved };
  },
  async saveSettings(s) {
    localStorage.setItem("hub-settings", JSON.stringify(s));
  },
  async pickExe() {
    return "C:\\Jogos\\Exemplo\\jogo.exe";
  },
  imageUrl: (p) => p,
  async inputProfiles() { return PROFILES; },
  async inputStatus(): Promise<InputStatus> {
    const t = Date.now() / 600;
    return {
      running: true, profile,
      pads: [{ id: 1, name: "DualSense Wireless Controller (demonstração)", family: "playstation", selected: true }],
      availability: { virtualPad: { ok: false, message: "Demonstração no navegador: sem driver" }, keyboardMouse: { ok: true, message: "Demonstração" } },
      pressed: Math.sin(t) > 0.6 ? ["a"] : [],
      state: { lx: Math.cos(t) * 0.8, ly: Math.sin(t) * 0.8, rx: 0, ry: 0, lt: (Math.sin(t) + 1) / 2, rt: 0 },
    };
  },
  async inputSetProfile(id) { profile = id; },
  async inputSelectPad() {},
  async inputRecheck() {},
  onReturnToHub() {},
  async steamWebStatus(): Promise<SteamWebStatus> {
    return { hasKey: steamKey, loggedIn, accountName: loggedIn ? "ricardo" : null, steamId: "76561198000000001", accounts: [{ steamId: "76561198000000001", name: "Ricardo", mostRecent: true }], owned: steamKey ? 3 : 0 };
  },
  async steamWebConfigure(apiKey) {
    steamKey = !!apiKey;
    games = games.filter((g) => g.installed);
    if (steamKey || loggedIn) addOwned();
  },
  async steamQrStart() { qrPolls = 0; return { svg: fakeQr(), intervalMs: 1500 }; },
  async steamQrPoll() {
    qrPolls++;
    if (qrPolls >= 4) { loggedIn = true; games = games.filter((g) => g.installed); addOwned(); return { state: "done", scanned: true, account: "ricardo" }; }
    return { state: "waiting", scanned: qrPolls >= 2 };
  },
  async steamQrCancel() {},
  async steamLogout() { loggedIn = false; games = games.filter((g) => g.installed); if (steamKey) addOwned(); },
  async xboxStatus(): Promise<XboxStatus> {
    return { loggedIn: xboxIn, gamertag: xboxIn ? "Ricardo" : null, owned: xboxIn ? 1 : 0, catalog: xboxIn ? 3 : 0 };
  },
  async xboxLoginStart() { xboxPolls = 0; return { userCode: "H7K2QX9P", url: "https://www.microsoft.com/link", svg: fakeQr(), intervalMs: 1500 }; },
  async xboxLoginPoll() {
    if (++xboxPolls >= 3) { xboxIn = true; games = games.filter((g) => g.connector !== "xbox"); addXbox(); return { state: "done", gamertag: "Ricardo" }; }
    return { state: "waiting" };
  },
  async xboxLoginCancel() {},
  async xboxLogout() { xboxIn = false; games = games.filter((g) => g.connector !== "xbox"); },
  async openUrl(url) { window.open(url, "_blank"); },
};
