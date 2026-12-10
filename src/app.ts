// SPDX-License-Identifier: GPL-3.0-or-later
//
// Interface do Hub: quatro destinos (Início, Biblioteca, Downloads, Ajustes),
// página do jogo, folhas e janelas. A navegação é espacial: todo elemento
// com a classe `f` recebe foco e o direcional escolhe o vizinho mais próximo.

import { api, inTauri, isWindows, shortcutLocalId, type Api } from "./api";
import { clearBackgroundArt, setBackground, setBackgroundArt } from "./background";
import { GLYPHS, startInput, type Action, type PadKind } from "./input";
import { applyTokens, baseOf, newerBase, resolveBuiltin, THEMES, type Theme } from "./theme";
import { cloneTheme, exportTheme, isTheme, q, QUESTIONS, STEPS, type Opt, type Question } from "./style";
import { padSvg, updatePad, type PadFamily } from "./pad";
import { applyMaster, loadSound, PACKS, PACK_ORDER, paramDef, play as sfx, resumeAudio, SND, SOUND_LIST, type SoundEv } from "./sound";
import type { XboxStatus, ConnectorStatus, Game, InputProfile, InputStatus, LibInfo, SteamWebStatus } from "./types";

type Screen =
  | "home" | "library" | "downloads" | "settings" | "game"
  | "accounts" | "controls" | "appearance" | "sounds" | "install-settings" | "about" | "steam" | "xbox" | "onboarding" | "style" | "style-adv";
const MAIN: Screen[] = ["home", "library", "downloads", "settings"];
type Overlay = null | "install" | "osk" | "add" | "confirm" | "more";
type Filter = "all" | "installed" | "missing" | "fav";
type Sort = "recent" | "az" | "time";
const SORTS: [Sort, string][] = [["recent", "Jogados recentemente"], ["az", "Nome (A–Z)"], ["time", "Mais jogados"]];

interface Hist { screen: Screen; fk: string; top: number; game: string }

const S = {
  api: null as unknown as Api,
  games: [] as Game[],
  connectors: [] as ConnectorStatus[],
  steamWeb: null as SteamWebStatus | null,
  xbox: null as XboxStatus | null,
  xboxCode: null as null | { userCode: string; url: string; svg: string; interval: number },
  profiles: [] as InputProfile[],
  pad: "none" as PadKind,
  screen: "home" as Screen,
  history: [] as Hist[],
  gameId: "",
  filter: "all" as Filter,
  store: "",
  sort: "recent" as Sort,
  favs: [] as string[],
  overlay: null as Overlay,
  fk: "",
  overlayFk: "",
  themeIdx: 0,
  accentIdx: 0,
  motionOff: false,
  askFolder: true,
  installLib: "",
  onboarded: false,
  obStep: 0,
  gameProfiles: {} as Record<string, string>,
  installs: {} as Record<string, { pct: number | null; since: number; msg: string }>,
  done: [] as { id: string; title: string }[],
  libs: [] as LibInfo[],
  sheetSel: "",
  installFor: null as Game | null,
  installPw: "",
  osk: { value: "", shift: false },
  confirm: null as null | { title: string; text: string; ok: string; danger?: boolean; run: () => void | Promise<void> },
  qr: null as null | { svg: string; scanned: boolean; interval: number },
  steamMode: "choose" as "choose" | "key",
  draft: null as Theme | null,
  draftBase: null as Theme | null,
  draftBaseIdx: 0,
  editingId: null as string | null,
  styleStep: 0,
  syncNote: "",
  advTab: 0,
  padModel: "auto" as "auto" | PadFamily,
  /** Família do controle em uso segundo o serviço de entrada (vale quando a Gamepad API não vê o controle). */
  padSvc: "none" as "none" | PadFamily,
  testing: false,
};

// ---------- utilidades ----------

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const theme = (): Theme => THEMES[S.themeIdx];
/** Família do controle em uso: a escolhida à mão ou a do controle ligado. */
const padFamily = (): PadFamily => (S.padModel !== "auto" ? S.padModel : S.pad === "playstation" || (S.pad === "none" && S.padSvc === "playstation") ? "playstation" : "xbox");
const glyph = () => GLYPHS[padFamily()];
const steamConnected = () => !!(S.steamWeb?.hasKey || S.steamWeb?.loggedIn);
const xboxConnected = () => !!S.xbox?.loggedIn;
const OS_NAMES: Record<string, string> = { windows: "Windows", linux: "Linux", macos: "macOS" };
const supported = (id: string) => S.connectors.find((c) => c.id === id)?.supported !== false;
/** "Funciona em: Windows, Linux e macOS" a partir do que o conector declara. */
const platLine = (id: string) => {
  const p = (S.connectors.find((c) => c.id === id)?.platforms ?? []).map((o) => OS_NAMES[o] ?? o);
  if (!p.length) return "";
  return `Funciona em: ${p.length > 1 ? `${p.slice(0, -1).join(", ")} e ${p[p.length - 1]}` : p[0]}`;
};
const profileName = (id: string) => S.profiles.find((p) => p.id === id)?.name ?? id;
const game = (id: string) => S.games.find((g) => g.id === id) ?? null;
const nInstalls = () => Object.keys(S.installs).length;

const saveSettings = () =>
  void S.api.saveSettings({
    theme: theme().id, accent: S.accentIdx, gameProfiles: S.gameProfiles, installLib: S.installLib,
    askFolder: S.askFolder, favs: S.favs, onboarded: S.onboarded, motionOff: S.motionOff, padModel: S.padModel, designV: DESIGN_V, sound: { ...SND },
    customThemes: THEMES.filter((x) => x.id.startsWith("custom-")),
  });

/** Versão do visual. Quem salvou outro tema antes do Palco volta para ele uma vez (os temas próprios continuam na lista). */
const DESIGN_V = 2;

const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
function ago(ts?: number | null): string | null {
  if (!ts) return null;
  const days = Math.round((ts * 1000 - Date.now()) / 86400000);
  if (days > -1) return "Hoje";
  if (days > -30) return rtf.format(days, "day");
  if (days > -365) return rtf.format(Math.round(days / 30), "month");
  return rtf.format(Math.round(days / 365), "year");
}
const hours = (m?: number | null) => (m ? `${m < 60 ? `${m} min` : `${Math.round(m / 60)} h`} jogadas` : null);
const gb = (b?: number | null) => (b ? `${(b / 1e9).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} GB` : null);
const initials = (t: string) => t.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
function hue(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
const img = (url: string | null | undefined, cls: string) =>
  url ? `<img class="${cls}" src="${esc(S.api.imageUrl(url))}" alt="" loading="lazy">` : "";

let toastTimer = 0;
let migratedDesign = false;
export function toast(msg: string) {
  sfx("toast");
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("on"), 3200);
}

// ---------- dados ----------

async function refresh() {
  try {
    const [snap, web, xb] = await Promise.all([S.api.refresh(), S.api.steamWebStatus().catch(() => null), S.api.xboxStatus().catch(() => null)]);
    S.steamWeb = web;
    S.xbox = xb;
    S.games = snap.games;
    S.connectors = snap.connectors;
    render();
  } catch (e) {
    toast(`Erro ao ler a biblioteca: ${e}`);
  }
}

const recents = () => S.games.filter((g) => g.installed && g.lastPlayed).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));

function libraryList(): Game[] {
  let l = S.games.filter((g) => {
    if (S.store && g.connector !== S.store) return false;
    if (S.filter === "installed") return g.installed;
    if (S.filter === "missing") return !g.installed;
    if (S.filter === "fav") return S.favs.includes(g.id);
    return true;
  });
  if (S.sort === "az") l = l.sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  else if (S.sort === "time") l = l.sort((a, b) => (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0));
  else l = l.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.title.localeCompare(b.title, "pt-BR"));
  return l;
}

// ---------- peças ----------

type Hint = [keyof ReturnType<typeof glyph> | "lbrb" | "lr", string];
function hints(items: Hint[]): string {
  const g = glyph();
  return `<footer class="ft">${items
    .map(([k, t]) => `<span>${k === "lbrb" ? `<kbd>${g.lb} ${g.rb}</kbd>` : k === "lr" ? `<kbd>◀ ▶</kbd>` : k === "menu" ? `<kbd>${g.menu}</kbd>` : `<kbd class="round">${g[k]}</kbd>`}${esc(t)}</span>`)
    .join("")}</footer>`;
}

function header(active: Screen): string {
  const tabs: [Screen, string][] = [["home", "Início"], ["library", "Biblioteca"], ["downloads", "Downloads"], ["settings", "Ajustes"]];
  const g = glyph();
  const n = nInstalls();
  const warn = S.connectors.filter((c) => c.message).map((c) => `${c.label}: ${c.message}`).join(" · ");
  return `<header class="hd">
    <div class="brand">OmniGaming <b>Hub</b></div>
    <nav class="tabs"><kbd>${g.lb}</kbd>${tabs
      .map(([s, name]) => `<button class="f tab${s === active ? " on" : ""}" data-k="tab:${s}" data-do="go" data-to="${s}">${name}${s === "downloads" && n ? `<i class="count">${n}</i>` : ""}</button>`)
      .join("")}<kbd>${g.rb}</kbd></nav>
    <div class="status">
      ${warn ? `<span class="warn" title="${esc(warn)}">⚠ ${esc(warn)}</span>` : ""}
      <span class="pad"><i class="dot${S.pad === "none" ? "" : " on"}"></i>${S.pad === "none" ? "Sem controle" : S.pad === "playstation" ? "DualSense" : "Controle"}</span>
      <span class="clock" id="clock"></span>
    </div></header>`;
}

function crumb(parent: string, title: string): string {
  return `<div class="crumb"><kbd class="round">${glyph().b}</kbd><span>${esc(parent)}</span><i>/</i><b>${esc(title)}</b></div>`;
}

function badge(g: Game): string {
  const ins = S.installs[g.id];
  if (ins) return `<span class="st busy">${ins.pct == null ? "…" : `${ins.pct}%`}</span><span class="prog"><i style="width:${ins.pct ?? 0}%"></i></span>`;
  if (!g.installed) return `<span class="st get">↓ Instalar</span>`;
  return `<span class="st ok">Instalado</span>`;
}

function gcard(g: Game, k: string, first = false): string {
  const kind = theme().layout.shelves.card;
  const art = kind === "portrait" ? g.art.portrait : g.art.landscape;
  return `<button class="f card${g.installed ? "" : " ghost"}" data-k="${esc(k)}" data-do="card" data-gid="${esc(g.id)}"${first ? " data-first" : ""} aria-label="${esc(g.title)}" style="--h:${hue(g.id)}">
    <span class="fallback">${esc(initials(g.title))}</span>${img(art, "art")}
    <span class="label">${esc(g.title)}</span>${badge(g)}${S.favs.includes(g.id) ? `<span class="fav">★</span>` : ""}
  </button>`;
}

/** Capa com o nome embaixo (Biblioteca): o nome nunca fica sobre a arte nem é cortado. */
function lcard(g: Game, k: string, first = false): string {
  return `<button class="f lc${g.installed ? "" : " ghost"}" data-k="${esc(k)}" data-do="card" data-gid="${esc(g.id)}"${first ? " data-first" : ""} aria-label="${esc(g.title)}">
    <span class="box card" style="--h:${hue(g.id)}"><span class="fallback">${esc(initials(g.title))}</span>${img(g.art.portrait, "art")}${badge(g)}${S.favs.includes(g.id) ? `<span class="fav">★</span>` : ""}</span>
    <span class="cap">${esc(g.title)}</span></button>`;
}

function shelf(title: string, list: Game[], key: string, first = false): string {
  if (!list.length) return "";
  return `<section class="shelf"><h2>${esc(title)}</h2><div class="track">${list.map((g, i) => gcard(g, `${key}:${g.id}`, first && i === 0)).join("")}</div></section>`;
}

function btn(label: string, kbd: string | null, o: { primary?: boolean; k: string; act: string; extra?: string; first?: boolean; danger?: boolean }): string {
  return `<button class="f btn${o.primary ? " primary" : ""}${o.danger ? " danger" : ""}" data-k="${o.k}" data-do="${o.act}"${o.first ? " data-first" : ""} ${o.extra ?? ""}>${kbd ? `<kbd class="round">${kbd}</kbd>` : ""}${label}</button>`;
}

function empty(title: string, text: string, actions = ""): string {
  return `<div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="actions">${actions}</div></div>`;
}

function toggle(label: string, on: boolean, k: string, act: string, hint = ""): string {
  return `<button class="f row-item" data-k="${k}" data-do="${act}" role="switch" aria-checked="${on}"><span><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ""}</span><i class="sw${on ? " on" : ""}"></i></button>`;
}

// ---------- telas ----------

const heroMeta = (h: Game) => [h.sourceLabel, hours(h.playtimeMinutes), ago(h.lastPlayed) ? `última vez ${ago(h.lastPlayed)!.toLowerCase()}` : null].filter(Boolean).join(" · ");

function homeHtml(): string {
  const g = glyph();
  const t = theme();
  const rec = recents();
  const hero = rec[0] ?? S.games.find((x) => x.installed) ?? S.games[0];
  const installing = Object.keys(S.installs).map(game).filter(Boolean) as Game[];
  const installed = S.games.filter((x) => x.installed && !rec.includes(x)).slice(0, 20);
  let body = "";
  if (!S.games.length) {
    body = empty("Sua biblioteca está vazia", "Conecte a Steam ou o Xbox, ou adicione um atalho para começar.",
      btn("Conectar lojas", g.a, { primary: true, k: "e:accounts", act: "go", extra: 'data-to="accounts" data-push="1"', first: true }) +
      btn("Adicionar atalho", null, { k: "e:add", act: "add-open" }));
  } else {
    if (hero && t.layout.blocks.includes("hero")) {
      const art = t.layout.hero.art === "hero" ? hero.art.hero ?? hero.art.landscape : hero.art.landscape;
      body += `<section class="hero"><div class="info">
        <span class="eyebrow" id="hero-eyebrow">${rec.length ? "Continuar jogando" : hero.installed ? "Instalado neste PC" : "Na sua conta"}</span>
        <h1 id="hero-title">${esc(hero.title)}</h1>
        <p class="meta" id="hero-meta">${esc(heroMeta(hero))}</p>
        <div class="actions">${btn(hero.installed ? "Jogar" : "Instalar", g.a, { primary: true, k: "hero:play", act: hero.installed ? "play" : "install", extra: `data-gid="${esc(hero.id)}" id="hero-play"`, first: true })}${btn("Detalhes", g.y, { k: "hero:open", act: "open-game", extra: `data-gid="${esc(hero.id)}" id="hero-open"` })}</div>
      </div>${t.animation.background === "art-blur" ? "" : `<div class="hero-art" style="--h:${hue(hero.id)}"><span class="fallback">${esc(initials(hero.title))}</span>${img(art, "art")}</div>`}</section>`;
    }
    const firstShelf = !(hero && t.layout.blocks.includes("hero"));
    body += shelf("Jogados recentemente", rec.slice(0, 12), "rec", firstShelf);
    body += shelf("Baixando agora", installing, "ins");
    body += shelf(rec.length ? "Instalados neste PC" : "Seus jogos", rec.length ? installed : S.games.filter((x) => x.installed).slice(0, 20), "ins2", firstShelf && !rec.length);
    if (!rec.length && !installing.length && !installed.length && !S.games.some((x) => x.installed)) body += shelf("Sua conta Steam", S.games.slice(0, 20), "own", true);
  }
  return `${header("home")}<div class="screen">${body}</div>${hints([["a", "Jogar"], ["y", "Detalhes"], ["lbrb", "Trocar destino"], ["menu", "Ajustes"]])}`;
}

function libraryHtml(): string {
  const g = glyph();
  const list = libraryList();
  const count = (f: (x: Game) => boolean) => S.games.filter((x) => (!S.store || x.connector === S.store) && f(x)).length;
  const chip = (label: string, on: boolean, k: string, act: string, v: string, n?: number) =>
    `<button class="f chip${on ? " on" : ""}" data-k="${k}" data-do="${act}" data-v="${v}">${label}${n != null ? `<small>${n}</small>` : ""}</button>`;
  const filters = `<div class="chips">${chip("Todos", S.filter === "all", "f:all", "filter", "all", count(() => true))}${chip("Instalados", S.filter === "installed", "f:installed", "filter", "installed", count((x) => x.installed))}${chip("Não instalados", S.filter === "missing", "f:missing", "filter", "missing", count((x) => !x.installed))}${chip("Favoritos", S.filter === "fav", "f:fav", "filter", "fav", count((x) => S.favs.includes(x.id)))}
    <span class="grow"></span><button class="f sortbtn" data-k="sort" data-do="sort"><kbd class="round">${g.x}</kbd>Ordenar: <b>${SORTS.find((s) => s[0] === S.sort)![1]}</b></button></div>`;
  const present = (["steam", "xbox", "shortcut"] as const).filter((c) => S.games.some((x) => x.connector === c));
  const storeNames: Record<string, string> = { steam: "Steam", xbox: "Xbox", shortcut: "Atalhos" };
  const stores = present.length > 1 ? `<div class="chips"><span class="lbl">Loja</span>${chip("Todas", !S.store, "s:all", "store", "")}${present.map((c) => chip(storeNames[c], S.store === c, `s:${c}`, "store", c)).join("")}</div>` : "";
  const grid = list.length
    ? `<div class="grid">${list.map((x, i) => lcard(x, `lib:${x.id}`, i === 0)).join("")}</div>`
    : empty(S.games.length ? "Nada com esses filtros" : "Sua biblioteca está vazia",
        S.games.length ? "Troque o filtro ou a loja para ver outros jogos." : "Conecte a Steam ou o Xbox, ou adicione um atalho.",
        S.games.length ? btn("Limpar filtros", null, { k: "e:clear", act: "clear-filters", first: true }) : btn("Conectar lojas", g.a, { primary: true, k: "e:acc", act: "go", extra: 'data-to="accounts" data-push="1"', first: true }));
  return `${header("library")}<div class="screen"><div class="filters">${filters}${stores}</div>${grid}</div>${hints([["a", "Abrir"], ["y", "Favoritar"], ["x", "Ordenar"], ["lbrb", "Trocar destino"]])}`;
}

function installLabel(id: string): string {
  const i = S.installs[id];
  return i.pct == null ? i.msg || "Aguardando o download começar…" : `Baixando… ${i.pct}%${i.msg && i.msg !== "Baixando…" ? ` · ${i.msg}` : ""}`;
}

function gameHtml(): string {
  const g = game(S.gameId);
  if (!g) return `${header("library")}<div class="screen">${empty("Jogo não encontrado", "Ele pode ter sido removido da biblioteca.", btn("Voltar", glyph().b, { k: "e:back", act: "back", first: true }))}</div>${hints([["b", "Voltar"]])}`;
  const gl = glyph();
  const art = theme().layout.hero.art === "hero" ? g.art.hero ?? g.art.landscape : g.art.landscape;
  const ins = S.installs[g.id];
  const prof = S.gameProfiles[g.id] ?? "off";
  const primary = ins
    ? btn(`Instalando… ${ins.pct ?? 0}%`, gl.a, { primary: true, k: "g:primary", act: "go", extra: 'data-to="downloads" data-push="1"', first: true })
    : g.installed ? btn("Jogar", gl.a, { primary: true, k: "g:primary", act: "play", extra: `data-gid="${esc(g.id)}"`, first: true })
    : btn("Instalar", gl.a, { primary: true, k: "g:primary", act: "install", extra: `data-gid="${esc(g.id)}"`, first: true });
  const fav = S.favs.includes(g.id);
  const kv = (k: string, v: string) => `<div><small>${k}</small><b>${esc(v)}</b></div>`;
  return `<div class="banner" style="--h:${hue(g.id)}"><span class="fallback">${esc(initials(g.title))}</span>${img(art, "art")}<i class="fade"></i>
      ${crumb("Biblioteca", g.title)}
      <div class="ttl"><h1>${esc(g.title)}</h1><div class="tags"><span>${esc(g.sourceLabel)}</span>${g.subscription ? `<span>${esc(g.subscription)}</span>` : ""}<span>${ins ? "Instalando" : g.installed ? "Instalado" : "Não instalado"}</span>${fav ? "<span>★ Favorito</span>" : ""}</div></div></div>
    <div class="screen game"><div class="cols">
      <div class="left"><div class="actions">${primary}${btn(fav ? "Desfavoritar" : "Favoritar", gl.y, { k: "g:fav", act: "fav", extra: `data-gid="${esc(g.id)}"` })}${btn("Mais…", gl.x, { k: "g:more", act: "more-open" })}</div>
        <p class="note">${ins ? esc(installLabel(g.id)) : g.installed ? "Pronto para jogar." : g.connector === "steam" ? "Este jogo está na sua conta Steam, mas não está instalado neste PC." : g.connector === "xbox" ? (g.subscription ? "Este jogo está no catálogo do Game Pass. A instalação é feita pelo app Xbox." : "Este jogo está na sua conta Xbox, mas não está instalado neste PC. A instalação é feita pelo app Xbox.") : ""}</p></div>
      <div class="right"><div class="kv">${kv("Tempo jogado", hours(g.playtimeMinutes)?.replace(" jogadas", "") ?? "Sem registro")}${kv("Último acesso", ago(g.lastPlayed) ?? "Nunca")}${kv("Tamanho", gb(g.sizeBytes) ?? "Desconhecido")}${kv("Origem", g.sourceLabel)}</div>
        <button class="f row-item" data-k="g:prof" data-do="cycle-profile" data-gid="${esc(g.id)}"><span><small>Controle neste jogo</small><b>${esc(profileName(prof))}</b></span><em>Trocar</em></button></div>
    </div></div>${hints([["a", g.installed ? "Jogar" : "Instalar"], ["y", "Favoritar"], ["x", "Mais opções"], ["b", "Voltar"]])}`;
}

function downloadsHtml(): string {
  const ids = Object.keys(S.installs);
  const item = (g: Game) => {
    const i = S.installs[g.id];
    return `<button class="f dl" data-k="dl:${esc(g.id)}" data-do="open-game" data-gid="${esc(g.id)}"${ids[0] === g.id ? " data-first" : ""}>
      <span class="thumb" style="--h:${hue(g.id)}">${img(g.art.landscape, "art")}<b>${esc(initials(g.title))}</b></span>
      <span class="body"><span class="t"><b>${esc(g.title)}</b><em data-pct="${esc(g.id)}">${i.pct == null ? "…" : `${i.pct}%`}</em></span>
      <span class="bar"><i data-bar="${esc(g.id)}" style="width:${i.pct ?? 0}%"></i></span>
      <small data-msg="${esc(g.id)}">${esc(installLabel(g.id))}</small></span></button>`;
  };
  const active = ids.map(game).filter(Boolean) as Game[];
  const doneList = S.done.map((d) => `<div class="row-item static"><span><b>✓ ${esc(d.title)}</b><small>Instalado nesta sessão</small></span></div>`).join("");
  const body = `${active.length ? `<h2 class="sec">Em andamento</h2><div class="stack">${active.map(item).join("")}</div>` : empty("Nenhum download em andamento", "Instale um jogo da sua biblioteca e o progresso aparece aqui.", btn("Ver jogos não instalados", null, { k: "e:miss", act: "show-missing", first: true }))}
    ${S.done.length ? `<h2 class="sec">Concluídos</h2><div class="stack">${doneList}</div>` : ""}`;
  return `${header("downloads")}<div class="screen narrow-screen">${body}</div>${hints([["a", "Abrir o jogo"], ["lbrb", "Trocar destino"]])}`;
}

function tile(title: string, text: string, icon: string, to: string, first = false, extra = ""): string {
  return `<button class="f tile" data-k="t:${to}" data-do="go" data-to="${to}" data-push="1"${first ? " data-first" : ""}><i>${icon}</i><b>${title}</b><small>${esc(text)}</small>${extra}</button>`;
}
const chipOk = (on: boolean, label: string) => `<span class="st-chip${on ? " ok" : ""}"><i></i>${esc(label)}</span>`;

function settingsHtml(): string {
  const accs = [S.steamWeb?.loggedIn ? `Steam: ${S.steamWeb.accountName ?? "conectada"}` : S.steamWeb?.hasKey ? "Steam: chave de API" : "", xboxConnected() ? `Xbox: ${S.xbox?.gamertag ?? "conectada"}` : ""].filter(Boolean);
  const acc = accs.length ? accs.join(" · ") : "Nenhuma loja conectada";
  const n = S.games.filter((g) => g.connector === "shortcut").length;
  return `${header("settings")}<div class="screen"><h2 class="sec">Ajustes</h2><p class="lead">Tudo que é do app fica aqui. O que é de um jogo fica na página dele.</p>
    <div class="tiles">${tile("Contas e lojas", `${acc} · ${n} ${n === 1 ? "atalho" : "atalhos"}`, "☁", "accounts", true, `<span class="st-row">${chipOk(!!steamConnected(), "Steam")}${chipOk(!!xboxConnected(), "Xbox")}</span>`)}${tile("Controles", S.pad === "none" ? "Nenhum controle conectado" : `${modelLabel()} · perfis e teste de botões`, "◎", "controls", false, padSvg(padFamily(), "mini"))}${tile("Aparência", `Tema ${theme().name}`, "◐", "appearance")}${tile("Sons", `${SND.on ? PACKS[SND.pack].n : "Desligados"} · estilo e ajustes`, "♪", "sounds")}${tile("Instalação", S.installLib ? `Pasta padrão: ${S.installLib}` : "Pasta padrão e SteamCMD", "↓", "install-settings")}${tile("Sobre", "Versão 0.1 · licença GPLv3", "i", "about")}</div></div>${hints([["a", "Abrir"], ["lbrb", "Trocar destino"]])}`;
}

function accountsHtml(): string {
  const g = glyph();
  const w = S.steamWeb;
  const nS = S.games.filter((x) => x.connector === "steam").length;
  const nA = S.games.filter((x) => x.connector === "shortcut").length;
  const nX = S.games.filter((x) => x.connector === "xbox").length;
  const conn = steamConnected();
  const row = (name: string, state: string, ok: boolean, lines: string[], actions: string, soon = false) =>
    `<div class="conn${soon ? " soon" : ""}"><span class="mark">${name[0]}</span><span class="info"><b>${name}<em class="${ok ? "ok" : ""}">${state}</em></b>${lines.map((l) => `<small>${esc(l)}</small>`).join("")}</span><span class="acts">${actions}</span></div>`;
  return `<div class="screen top-pad">${crumb("Ajustes", "Contas e lojas")}<h2 class="sec">Contas e lojas</h2><p class="lead">De onde vêm os jogos da sua biblioteca.</p>
    <div class="stack">
    ${row("Steam", conn ? "Conectada" : "Não conectada", conn, conn ? [`${w?.loggedIn ? `Conta ${w.accountName ?? ""} · ` : ""}${nS} jogos na biblioteca`, w?.message ?? "", platLine("steam")].filter(Boolean) : [`${nS} jogos instalados lidos deste PC`, "Conecte a conta para ver também os não instalados.", platLine("steam")],
      conn ? btn("Sincronizar", g.a, { primary: true, k: "a:sync", act: "sync", first: true }) + btn("Gerenciar", null, { k: "a:steam", act: "go", extra: 'data-to="steam" data-push="1"' })
        : btn("Conectar", g.a, { primary: true, k: "a:steam", act: "go", extra: 'data-to="steam" data-push="1"', first: true }))}
    ${supported("xbox")
      ? row("Xbox e Game Pass", xboxConnected() ? "Conectada" : "Não conectada", xboxConnected(), xboxConnected() ? [`${S.xbox?.gamertag ? `Conta ${S.xbox.gamertag} · ` : ""}${nX} jogos (instalados, da conta e do Game Pass)`, S.xbox?.message ?? "", platLine("xbox")].filter(Boolean) : [`${nX} jogos instalados lidos deste PC`, "Conecte a conta para ver a biblioteca e o catálogo do Game Pass.", platLine("xbox")],
        xboxConnected() ? btn("Sincronizar", g.a, { primary: true, k: "a:xsync", act: "sync" }) + btn("Gerenciar", null, { k: "a:xbox", act: "go", extra: 'data-to="xbox" data-push="1"' })
          : btn("Conectar", g.a, { primary: true, k: "a:xbox", act: "go", extra: 'data-to="xbox" data-push="1"' }))
      : row("Xbox e Game Pass", "Indisponível neste sistema", false, [platLine("xbox"), "Por enquanto o Xbox só funciona no Windows."], "", true)}
    ${row("Atalhos manuais", `${nA} ${nA === 1 ? "atalho" : "atalhos"}`, true, ["Emuladores e jogos fora de lojas", platLine("shortcut")].filter(Boolean), btn("Adicionar", null, { k: "a:add", act: "add-open" }))}
    ${row("Epic Games", "Em breve", false, ["Previsto depois do primeiro lançamento"], "", true)}
    ${row("GOG", "Em breve", false, ["Previsto depois do primeiro lançamento"], "", true)}
    </div></div>${hints([["a", "Escolher"], ["b", "Voltar"]])}`;
}

function steamHtml(): string {
  const g = glyph();
  const w = S.steamWeb;
  const step = (n: number, t: string, on: boolean) => `<span class="stp${on ? " on" : ""}"><i>${n}</i>${t}</span>`;
  let main = "";
  let steps = "";
  if (S.qr) {
    steps = `<div class="steps-bar">${step(1, "Método", false)}<hr>${step(2, "Ler o QR code", true)}<hr>${step(3, "Pronto", false)}</div>`;
    main = `<div class="qr-row"><div class="qr-box" id="qr-box">${S.qr.svg}</div><div><h2>Leia com o app Steam</h2>
      <ol class="steps"><li>Abra o app <b>Steam</b> no celular.</li><li>Use a leitura de QR code do app (ícone de QR code ou câmera).</li><li>Aponte para o código e confirme o login.</li></ol>
      <p class="wait"><i></i><span id="qr-status">${S.qr.scanned ? "Código lido. Confirme no celular." : "Aguardando a leitura…"}</span></p>
      <div class="actions">${btn("Cancelar", g.b, { k: "s:cancel", act: "qr-cancel", first: true })}${btn("Usar chave de API", g.y, { k: "s:key", act: "steam-key" })}</div></div></div>`;
  } else if (w?.loggedIn || w?.hasKey) {
    main = `<div class="panel"><h2>${w.loggedIn ? "Conectada por QR code" : "Conectada por chave de API"}</h2>
      <p class="lead">${w.loggedIn ? `Conta <b>${esc(w.accountName ?? "")}</b>. O Hub guarda o login só neste PC.` : "A chave fica só neste PC."} ${w.owned} jogos na conta.${w.message ? ` ⚠ ${esc(w.message)}` : ""}</p>
      ${S.syncNote ? `<p class="sync-note">${esc(S.syncNote)}</p>` : ""}<div class="actions">${S.history[S.history.length - 1]?.screen === "onboarding" ? btn("Continuar", g.a, { primary: true, k: "s:next", act: "ob-after-connect", first: true }) + btn("Sincronizar agora", null, { k: "s:sync", act: "sync" }) : btn("Sincronizar agora", g.a, { primary: true, k: "s:sync", act: "sync", first: true })}${w.loggedIn ? btn("Sair da conta", null, { k: "s:out", act: "steam-logout", danger: true }) : btn("Remover chave", null, { k: "s:out", act: "steam-disconnect", danger: true })}${w.hasKey ? "" : btn("Usar chave de API", null, { k: "s:key", act: "steam-key" })}</div></div>`;
  } else if (S.steamMode === "key") {
    steps = "";
    main = `<form class="panel" id="steam-form"><h2>Chave da Steam Web API</h2><ol class="steps"><li>Abra <b>steamcommunity.com/dev/apikey</b> e entre com a sua conta.</li><li>Em "Domain name" escreva qualquer coisa (ex.: <i>localhost</i>) e confirme.</li><li>Copie a chave e cole abaixo.</li></ol>
      ${btn("Abrir a página da chave", null, { k: "s:open", act: "open-apikey" })}
      <label><span>Chave da Steam Web API</span><input class="f" data-k="s:key-in" name="key" autocomplete="off" spellcheck="false" placeholder="32 letras e números"></label>
      <label><span>SteamID (opcional, 17 dígitos)</span><input class="f" data-k="s:sid-in" name="sid" autocomplete="off" value="${esc(w?.steamId ?? "")}"></label>
      ${w?.message ? `<p class="bad">⚠ ${esc(w.message)}</p>` : ""}
      <div class="actions"><button type="submit" class="f btn primary" data-k="s:save" data-first>Salvar chave</button>${btn("Voltar", g.b, { k: "s:back", act: "steam-choose" })}</div></form>`;
  } else {
    steps = `<div class="steps-bar">${step(1, "Método", true)}<hr>${step(2, "Ler o QR code", false)}<hr>${step(3, "Pronto", false)}</div>`;
    main = `<h2>Como quer entrar?</h2><div class="choices">
      <button class="f choice" data-k="s:qr" data-do="qr-start" data-first><i>▦</i><b>QR code <em>Recomendado</em></b><small>Aprove pelo app da Steam no celular. Sem digitar senha aqui.</small></button>
      <button class="f choice" data-k="s:key" data-do="steam-key"><i>⌨</i><b>Chave da Web API</b><small>Cole uma chave gratuita da Steam. Precisa de teclado.</small></button></div>`;
  }
  return `<div class="screen top-pad">${crumb("Contas e lojas", "Conectar Steam")}${steps}${main}</div>${hints(S.qr ? [["b", "Cancelar"], ["y", "Outro método"]] : [["a", "Escolher"], ["b", "Voltar"]])}`;
}

const FAMILY_NAME: Record<PadFamily, string> = { playstation: "DualSense", xbox: "Controle Xbox" };
function modelLabel(): string {
  if (S.padModel !== "auto") return FAMILY_NAME[S.padModel];
  return S.pad === "none" && S.padSvc === "none" ? `Automático: nenhum ligado, mostrando ${FAMILY_NAME[padFamily()]}` : `Automático: ${FAMILY_NAME[padFamily()]}`;
}

function controlsHtml(): string {
  const g = glyph();
  const fam = padFamily();
  const key = (t: string, label: string) => `<span class="lg"><kbd class="round">${t}</kbd>${label}</span>`;
  const legend = [key(g.a, "Abrir e confirmar"), key(g.b, "Voltar"), key(g.y, "Favoritar"), key(g.x, "Mudar a ordem"), `<span class="lg"><kbd>${g.lb} ${g.rb}</kbd>Trocar de destino</span>`, `<span class="lg"><kbd>${g.menu}</kbd>Ajustes rápidos</span>`].join("");
  return `<div class="screen top-pad ctl">${crumb("Ajustes", "Controles")}
    <div class="ctl-top"><h1>Controles</h1><p>${esc(modelLabel())}</p></div>
    <div class="ctl-cols">
      <div class="ctl-left">
        <button class="f row-item" data-k="c:model" data-do="ctl-model" data-first><span><b>Modelo do controle</b><small>O desenho e os símbolos dos botões seguem o modelo. No automático, o Hub reconhece o controle ligado.</small></span><em>${S.padModel === "auto" ? "Automático" : esc(FAMILY_NAME[S.padModel])}</em></button>
        <button class="f row-item" data-k="c:test" data-do="ctl-test"><span><b>Testar controle</b><small>Abre uma tela só para o teste: nada no Hub reage enquanto você aperta. Segure ${g.b} por 2 segundos para sair.</small></span><em>Abrir teste</em></button>
        <h3>Perfil agora <small class="dim">(cada jogo escolhe o seu na página dele)</small></h3>
        <div class="ctl-list">${S.profiles.map((p) => `<button class="f ctl-item" data-k="p:${p.id}" data-do="set-profile" data-profile="${p.id}"><b>${esc(p.name)}</b><small>${esc(p.description)}</small></button>`).join("")}</div>
        <h3>Conectados</h3><div class="ctl-list" id="ctl-pads"><p class="dim">Procurando…</p></div>
      </div>
      <div class="ctl-panel">${padSvg(fam, "big")}<div class="legend">${legend}</div></div>
    </div>
    <p class="drivers" id="ctl-drivers"></p>
    <p class="dim">Durante um jogo, segure o botão ${fam === "playstation" ? "PS" : "Xbox"} (ou Back + Start) para voltar ao Hub.</p>
    ${S.testing ? testHtml(fam) : ""}</div>${S.testing ? "" : hints([["a", "Escolher"], ["b", "Voltar"]])}`;
}

function testHtml(fam: PadFamily): string {
  const g = glyph();
  return `<div class="ctl-test"><div class="ct-head"><div><p>${esc(modelLabel())}</p><h1>Teste do controle</h1></div>
    <p class="ct-note">Enquanto o teste está aberto, nenhum botão mexe no Hub. No teclado: setas, Enter, Backspace, X, Y, Q, E, e Z e C são os gatilhos.</p></div>
    <div class="ct-main">${padSvg(fam, "huge")}
      <div class="ct-read"><div><small>Último botão</small><b id="ct-last">Aperte algum botão</b></div>
        <div><small>Analógicos</small><div class="ct-sticks"><span class="stick"><i id="ct-ls"></i></span><span class="stick"><i id="ct-rs"></i></span></div></div>
        <div><small>Gatilhos</small><b id="ct-trg"></b></div></div></div>
    <div class="ct-foot"><span class="lg"><kbd class="round">${g.b}</kbd>Segure por 2 segundos para sair</span><span class="ct-bar"><i id="ct-hold"></i></span><span class="grow"></span>
      <button class="link" data-do="ctl-test-exit">Sair com o mouse</button></div></div>`;
}

function miniLayout(t: Theme): string {
  return t.layout.blocks.map((b) => {
    if (b === "hero") return `<i class="m-hero" style="background:${t.accents[0].c}"></i>`;
    if (b === "shelves") return `<i class="m-shelf ${t.layout.shelves.card}" style="--c:${t.tokens.panel}"></i>`;
    return `<i class="m-bar" style="background:${t.tokens.panel}"></i>`;
  }).join("");
}
function describe(t: Theme): string {
  const bg = { none: "fundo fixo", drift: "fundo animado", particles: "partículas", "art-blur": "arte do jogo no fundo" }[t.animation.background];
  return `${t.layout.shelves.card === "portrait" ? "capas verticais" : "cartões largos"} · ${bg}`;
}
function themeCards(): string {
  return `<div class="themes">${THEMES.map((x, i) => `<button class="f theme-card${i === S.themeIdx ? " on" : ""}" data-k="th:${i}" data-do="theme" data-i="${i}"${i === S.themeIdx ? " data-first" : ""} style="background:${x.tokens.panel};color:${x.tokens.text}"><span class="mini" style="background:${x.tokens.bg}">${miniLayout(x)}</span><b>${esc(x.name)}</b><small>${describe(x)}</small></button>`).join("")}</div>`;
}

function appearanceHtml(): string {
  const t = theme();
  return `<div class="screen top-pad">${crumb("Ajustes", "Aparência")}<h2 class="sec">Tema</h2><p class="lead">O layout muda junto: blocos, cartões e animações.</p>${themeCards()}${newerBase(t) ? `<p class="lead">O tema base deste estilo foi atualizado.</p>` : ""}
    <h2 class="sec">Cor de destaque</h2><div class="swatches">${t.accents.map((a, i) => `<button class="f swatch${i === S.accentIdx ? " on" : ""}" data-k="ac:${i}" data-do="accent" data-i="${i}" style="background:${a.c}" aria-label="${esc(a.name)}"></button>`).join("")}</div>
    <div class="actions">${btn("Criar meu estilo", null, { primary: true, k: "ap:new", act: "style-new" })}${btn("Restaurar visual padrão", null, { k: "ap:reset", act: "theme-reset" })}${t.id.startsWith("custom-") ? btn("Editar este estilo", null, { k: "ap:edit", act: "style-edit" }) + (newerBase(t) ? btn("Atualizar base", null, { k: "ap:upd", act: "style-update" }) : "") + btn("Excluir", null, { k: "ap:del", act: "style-del", danger: true }) : ""}</div>
    <div class="stack narrow">${toggle("Reduzir movimento", S.motionOff, "mo", "toggle-motion", "Desliga animações de fundo e transições")}</div></div>${hints([["a", "Escolher"], ["b", "Voltar"]])}`;
}

// ---------- sons ----------

const sndVal = (k: string) => (SND as unknown as Record<string, number>)[k];
function sndSlider(k: string): string {
  const d = paramDef(k)!;
  const v = sndVal(k);
  const pc = ((v - d.min) / (d.max - d.min)) * 100;
  return `<div class="f sn-slider" tabindex="0" data-k="sn:${k}" data-do="snd-param" data-p="${k}" role="slider" aria-label="${esc(d.label)}" aria-valuemin="${d.min}" aria-valuemax="${d.max}" aria-valuenow="${v}"><div class="l"><span>${esc(d.label)}</span><span class="v">${esc(d.fmt(v))}</span></div><div class="tr"><i style="width:${pc}%"></i></div><small>${esc(d.hint)}</small></div>`;
}
function soundsHtml(): string {
  const p = PACKS[SND.pack];
  const cards = PACK_ORDER.map((id) => `<button class="f sn-card${id === SND.pack ? " sel" : ""}" data-k="sp:${id}" data-do="snd-pack" data-pack="${id}"${id === SND.pack ? " data-first" : ""} style="background:linear-gradient(135deg,${PACKS[id].c[0]},${PACKS[id].c[1]})"><span class="ck">Em uso</span><b>${esc(PACKS[id].n)}</b><small>${esc(PACKS[id].i)}</small></button>`).join("");
  const chips = SOUND_LIST.map(([id, n]) => `<button class="f sn-chip" data-k="se:${id}" data-do="snd-play" data-ev="${id}">${esc(n)}</button>`).join("");
  return `<div class="screen top-pad snd">${crumb("Ajustes", "Sons")}<h2 class="sec">Escolha o som do Hub</h2>
    <div class="sn-shelf">${cards}</div>
    <div class="sn-hero"><div><h3>${esc(p.n)} <span>· ${esc(p.i)}</span></h3><p>${esc(p.d)}</p>
      <div class="sn-wave" id="sn-wave">${"<i></i>".repeat(26)}</div><div class="sn-chips">${chips}</div></div>
      <div><div class="sn-grid">${["vol", "semi", "tail", "bright", "rise"].map(sndSlider).join("")}${toggle("Sons ligados", SND.on, "sn:on", "snd-toggle-on", "Liga ou desliga todos")}</div></div></div>
    <h3 class="sn-sub">Volume por tipo de som</h3>
    <div class="sn-grid3">${["gN", "gA", "gW"].map(sndSlider).join("")}${toggle("Prévia ao passar", SND.preview, "sn:prev", "snd-toggle-prev", "Toca o estilo ao focar nele")}</div></div>${hints([["a", "Escolher"], ["lr", "Ajustar"], ["b", "Voltar"]])}`;
}
function soundWave() {
  const bars = Array.from(document.querySelectorAll<HTMLElement>("#sn-wave i"));
  if (!bars.length) return;
  let n = 0;
  const h = window.setInterval(() => {
    bars.forEach((b) => { b.style.height = n > 14 ? "" : `${6 + Math.random() * 40}px`; });
    if (++n > 15) clearInterval(h);
  }, 70);
}
let saveTimer = 0, sampleTimer = 0, lastLimit = 0;
function setParam(k: string, raw: number) {
  const d = paramDef(k);
  if (!d) return;
  const v = Math.max(d.min, Math.min(d.max, raw));
  if (v === sndVal(k)) { if (performance.now() - lastLimit > 350) { lastLimit = performance.now(); sfx("blocked"); } return; }
  (SND as unknown as Record<string, number>)[k] = v;
  applyMaster();
  const el = document.querySelector<HTMLElement>(`.sn-slider[data-p="${k}"]`);
  if (el) {
    el.setAttribute("aria-valuenow", String(v));
    const val = el.querySelector(".v"); if (val) val.textContent = d.fmt(v);
    const fill = el.querySelector<HTMLElement>(".tr i"); if (fill) fill.style.width = `${((v - d.min) / (d.max - d.min)) * 100}%`;
  }
  clearTimeout(saveTimer); saveTimer = window.setTimeout(saveSettings, 500);
  clearTimeout(sampleTimer); sampleTimer = window.setTimeout(() => sampleParam(k), 90);
}
/** Toca um som de exemplo para a pessoa ouvir o efeito do controle que mexeu. */
function sampleParam(k: string) {
  if (k === "gW") sfx("toast");
  else if (k === "gN") sfx("move");
  else if (k === "rise") sfx("move", { pitch: Math.pow(2, (3 * SND.rise) / 100 / 12) });
  else sfx("select");
}
function adjustSlider(el: HTMLElement, dir: 1 | -1) {
  const d = paramDef(el.dataset.p ?? "");
  if (d) setParam(d.key, sndVal(d.key) + dir * d.step);
}

function installSettingsHtml(): string {
  const libs = S.libs.length ? S.libs.map((l) => `<button class="f row-item" data-k="il:${esc(l.path)}" data-do="default-lib" data-p="${esc(l.path)}"><span><b>${esc(l.path)}</b><small>${gb(l.freeBytes) ? `${gb(l.freeBytes)} livres` : ""}</small></span><i class="radio${S.installLib === l.path ? " on" : ""}"></i></button>`).join("") : `<p class="dim">${steamConnected() ? "Nenhuma pasta de biblioteca da Steam encontrada." : "Instale a Steam e conecte a conta para escolher pastas."}</p>`;
  return `<div class="screen top-pad">${crumb("Ajustes", "Instalação")}<h2 class="sec">Pasta padrão</h2><p class="lead">Onde instalar os jogos da Steam por aqui.</p><div class="stack narrow">${libs}</div>
    <div class="stack narrow">${toggle("Perguntar a pasta a cada instalação", S.askFolder, "ask", "toggle-ask", "Desligado: instala direto na pasta padrão")}</div>
    <p class="lead">O Hub usa o SteamCMD, ferramenta oficial da Valve, para instalar na pasta escolhida. Na primeira vez ele pede a sua senha da Steam; depois lembra o login.</p></div>${hints([["a", "Escolher"], ["b", "Voltar"]])}`;
}

function aboutHtml(): string {
  return `<div class="screen top-pad">${crumb("Ajustes", "Sobre")}<h2 class="sec">OmniGaming Hub</h2><p class="lead">Versão 0.1 (protótipo) · software livre, licença GPLv3.</p><p class="dim">Código em execução: ${esc(__BUILD__)}</p>
    <div class="actions">${btn("Atualizar biblioteca", null, { k: "ab:refresh", act: "sync", first: true })}${btn("Rever a primeira execução", null, { k: "ab:ob", act: "onboarding" })}</div></div>${hints([["a", "Escolher"], ["b", "Voltar"]])}`;
}

function xboxHtml(): string {
  const g = glyph();
  const x = S.xbox;
  const step = (n: number, t: string, on: boolean) => `<span class="stp${on ? " on" : ""}"><i>${n}</i>${t}</span>`;
  let main = "";
  let steps = "";
  if (!supported("xbox")) {
    main = `<div class="panel"><h2>Xbox indisponível neste sistema</h2><p class="lead">${esc(platLine("xbox"))}. O Hub usa o app Xbox e o Windows para abrir e instalar os jogos, então por enquanto o Xbox e o Game Pass ficam só no Windows.</p>
      <div class="actions">${btn("Voltar", g.b, { k: "x:back", act: "back", first: true })}</div></div>`;
  } else if (S.xboxCode) {
    const c = S.xboxCode;
    steps = `<div class="steps-bar">${step(1, "Método", false)}<hr>${step(2, "Digitar o código", true)}<hr>${step(3, "Pronto", false)}</div>`;
    main = `<div class="qr-row"><div class="qr-box" id="qr-box">${c.svg}</div><div><h2>Entre com a conta Microsoft</h2>
      <ol class="steps"><li>No celular ou PC, abra <b>${esc(c.url.replace(/^https?:\/\//, ""))}</b> (ou leia o QR code).</li><li>Digite o código <b class="code">${esc(c.userCode)}</b>.</li><li>Entre com a conta do Xbox e confirme.</li></ol>
      <p class="wait"><i></i><span>Aguardando a confirmação…</span></p>
      <div class="actions">${btn("Cancelar", g.b, { k: "x:cancel", act: "xbox-cancel", first: true })}</div></div></div>`;
  } else if (x?.loggedIn) {
    main = `<div class="panel"><h2>Conta Xbox conectada</h2>
      <p class="lead">${x.gamertag ? `Gamertag <b>${esc(x.gamertag)}</b>. ` : ""}O Hub guarda o login só neste PC. ${x.owned} jogos na conta e ${x.catalog} no catálogo do Game Pass de PC.${x.message ? ` ⚠ ${esc(x.message)}` : ""}</p>
      <p class="lead">Para instalar, o Hub abre a página do jogo no app Xbox e acompanha o progresso. A Microsoft não oferece uma API de instalação para outros apps.</p>
      ${S.syncNote ? `<p class="sync-note">${esc(S.syncNote)}</p>` : ""}<div class="actions">${S.history[S.history.length - 1]?.screen === "onboarding" ? btn("Continuar", g.a, { primary: true, k: "x:next", act: "ob-after-connect", first: true }) + btn("Sincronizar agora", null, { k: "x:sync", act: "sync" }) : btn("Sincronizar agora", g.a, { primary: true, k: "x:sync", act: "sync", first: true })}${btn("Sair da conta", null, { k: "x:out", act: "xbox-logout", danger: true })}</div></div>`;
  } else {
    steps = `<div class="steps-bar">${step(1, "Método", true)}<hr>${step(2, "Digitar o código", false)}<hr>${step(3, "Pronto", false)}</div>`;
    main = `<h2>Conectar o Xbox</h2><div class="choices">
      <button class="f choice" data-k="x:code" data-do="xbox-start" data-first><i>▦</i><b>Código na TV <em>Recomendado</em></b><small>Digite um código em microsoft.com/link, no celular. Sem digitar senha aqui.</small></button></div>
      <p class="lead">Mostra os jogos instalados, a biblioteca da conta, horas jogadas e o catálogo do Game Pass de PC.</p>`;
  }
  return `<div class="screen top-pad">${crumb("Contas e lojas", "Conectar Xbox")}${steps}${main}</div>${hints(S.xboxCode ? [["b", "Cancelar"]] : [["a", "Escolher"], ["b", "Voltar"]])}`;
}

function onboardingHtml(): string {
  const g = glyph();
  const dots = `<div class="dots">${[0, 1, 2, 3].map((i) => `<i class="${i === S.obStep ? "on" : ""}"></i>`).join("")}</div>`;
  const nav = (next: string, first = true) => `<div class="actions center">${btn(next, g.a, { primary: true, k: "ob:next", act: "ob-next", first })}${S.obStep ? btn("Voltar", g.b, { k: "ob:back", act: "ob-back" }) : ""}</div>`;
  let body = "";
  if (S.obStep === 0) body = `<h1>Bem-vindo ao OmniGaming Hub</h1><p class="lead big">Todos os seus jogos num lugar só, feito para jogar do sofá com o controle.</p>${nav("Começar")}`;
  else if (S.obStep === 1) body = `<h1>De onde vêm seus jogos?</h1><p class="lead big">Conecte o que você tem agora. Dá para mudar depois em Ajustes.</p>
    <div class="choices"><button class="f choice" data-k="ob:steam" data-do="go" data-to="steam" data-push="1" data-first><i>☁</i><b>Steam</b><small>${steamConnected() ? "Já conectada." : "Entre com o QR code e veja a biblioteca inteira."}</small></button>
    ${supported("xbox") ? `<button class="f choice" data-k="ob:xbox" data-do="go" data-to="xbox" data-push="1"><i>◈</i><b>Xbox e Game Pass</b><small>${xboxConnected() ? "Já conectada." : "Entre com um código e veja o catálogo do Game Pass."}</small></button>` : ""}
    <button class="f choice" data-k="ob:add" data-do="add-open"><i>＋</i><b>Atalhos</b><small>Emuladores e jogos fora de lojas.</small></button></div>${nav("Continuar", false)}`;
  else if (S.obStep === 2) body = `<h1>Seu controle</h1><p class="lead big">${S.pad === "none" ? "Nenhum controle detectado. Conecte por USB ou Bluetooth, ou use o teclado: setas, Enter e Esc." : `Controle detectado. Use o direcional para mover, ${g.a} para confirmar e ${g.b} para voltar.`}</p>${nav("Continuar")}`;
  else body = `<h1>Escolha o visual</h1><p class="lead big">Cada tema muda o layout, não só as cores.</p>${themeCards()}${nav("Concluir", false)}`;
  return `<div class="screen onboarding">${dots}${body}</div>`;
}

function screenHtml(): string {
  switch (S.screen) {
    case "home": return homeHtml();
    case "library": return libraryHtml();
    case "game": return gameHtml();
    case "downloads": return downloadsHtml();
    case "settings": return settingsHtml();
    case "accounts": return accountsHtml();
    case "steam": return steamHtml();
    case "xbox": return xboxHtml();
    case "controls": return controlsHtml();
    case "appearance": return appearanceHtml();
    case "sounds": return soundsHtml();
    case "install-settings": return installSettingsHtml();
    case "about": return aboutHtml();
    case "onboarding": return onboardingHtml();
    case "style": return styleHtml();
    case "style-adv": return styleAdvHtml();
  }
}

// ---------- criar estilo ----------

const isStyle = (s: Screen) => s === "style" || s === "style-adv";
const ADV_TABS: { id: Question["group"]; name: string }[] = [{ id: "layout", name: "Layout" }, { id: "style", name: "Estilo" }, { id: "motion", name: "Animação" }];

function applyDraft() {
  if (!S.draft) return;
  applyTokens(S.draft, S.draft.accents[0]);
  setBackground(S.draft, S.motionOff);
}
function refreshDraft() { applyDraft(); render(); }
function discardDraft() { S.draft = null; applyTokensNow(); }

function startStyle(edit: boolean) {
  S.draft = cloneTheme(theme());
  if (!S.draft.id.startsWith("custom-") || !S.draft.base) S.draft.base = baseOf(theme());
  S.draftBase = cloneTheme(S.draft);
  S.editingId = edit ? theme().id : null;
  S.styleStep = edit ? 1 : 0;
  S.advTab = 0;
  go("style", { push: true });
}

function currentIdx(qq: Question): number {
  const v = qq.get(S.draft!);
  return Math.max(0, qq.opts(S.draft!).findIndex((o) => o.v === v));
}
function setQ(qid: string, i: number) {
  const qq = q(qid);
  const o = qq.opts(S.draft!)[i];
  if (!o || !S.draft) return;
  qq.set(S.draft, o.v);
  refreshDraft();
}
function adjust(qid: string, d: number) {
  const qq = q(qid);
  const n = qq.opts(S.draft!).length;
  setQ(qid, (currentIdx(qq) + d + n) % n);
}

function previewHtml(t: Theme): string {
  const k = 0.27;
  const hero = t.layout.blocks.includes("hero");
  const por = t.layout.shelves.card === "portrait";
  const cw = Math.round(t.layout.shelves.cardWidth * k);
  const ch = Math.round(por ? cw * 1.5 : (cw * 215) / 460);
  const gap = Math.max(3, Math.round(t.layout.shelves.gap * k));
  const shelves = hero && por ? 1 : 2;
  const card = (i: number) => `<i class="pv-card${i === 1 ? " on" : ""}" style="width:${cw}px;height:${ch}px;background:linear-gradient(135deg,hsl(${(i * 47 + 12) % 360} 48% 38%),hsl(${(i * 47 + 50) % 360} 48% 22%))"></i>`;
  const shelf = `<div class="pv-shelf">${t.layout.shelves.labels ? `<b class="pv-lab"></b>` : ""}<div class="pv-track" style="gap:${gap}px">${[0, 1, 2, 3, 4, 5, 6].map(card).join("")}</div></div>`;
  return `<div class="pv" aria-hidden="true"><div class="pv-hd"><b></b><span><i class="on"></i><i></i><i></i></span></div>
    ${hero ? `<div class="pv-hero" style="height:${Math.round(t.layout.hero.height * k)}px"><div><u></u><b></b><s></s><em></em></div><i></i></div>` : ""}${shelf.repeat(shelves)}</div>`;
}

function optBtn(qid: string, o: Opt, i: number, on: boolean, first: boolean): string {
  return `<button class="f opt${on ? " on" : ""}" data-k="op:${qid}:${i}" data-do="st-set" data-q="${qid}" data-i="${i}"${first ? " data-first" : ""}><b>${esc(o.label)}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ""}</button>`;
}

function styleHtml(): string {
  const d = S.draft;
  if (!d) return `<div class="screen top-pad">${empty("Nada para editar", "Volte para Aparência.", btn("Voltar", glyph().b, { k: "e:back", act: "back", first: true }))}</div>`;
  const g = glyph();
  const step = STEPS[S.styleStep];
  const bar = `<div class="steps-bar">${STEPS.map((s, i) => `<span class="stp${i === S.styleStep ? " on" : ""}"><i>${i < S.styleStep ? "✓" : i + 1}</i>${esc(s.name)}</span>`).join("<hr>")}</div>`;
  let body = "";
  if (S.styleStep === 0) {
    body = `<div class="themes">${THEMES.map((x, i) => `<button class="f theme-card${i === S.draftBaseIdx ? " on" : ""}" data-k="sb:${i}" data-do="st-base" data-i="${i}"${i === S.draftBaseIdx ? " data-first" : ""} style="background:${x.tokens.panel};color:${x.tokens.text}"><span class="mini" style="background:${x.tokens.bg}">${miniLayout(x)}</span><b>${esc(x.name)}</b><small>${describe(x)}</small></button>`).join("")}</div>`;
  } else if (S.styleStep < 4) {
    let firstDone = false;
    body = step.qs.map((id) => {
      const qq = q(id);
      const all = qq.opts(d);
      const idxs = qq.quick ?? all.map((_, i) => i);
      const cur = currentIdx(qq);
      const row = idxs.map((i) => {
        const first = !firstDone && i === cur; if (first) firstDone = true;
        return optBtn(id, all[i], i, i === cur, first);
      }).join("");
      return `<div class="qrow"><h3>${esc(qq.label)}</h3><div class="opt-row">${row}</div></div>`;
    }).join("");
  } else {
    const parts = ["card", "palette", "accent", "focus", "bg"].map((id) => { const qq = q(id); return qq.opts(d)[currentIdx(qq)].label; });
    body = `<p class="lead big">${esc(parts.join(" · "))}</p>`;
  }
  const next = S.styleStep < 4 ? btn(`Próximo: ${STEPS[S.styleStep + 1].name}`, g.a, { primary: true, k: "st:next", act: "st-next" })
    : btn(S.editingId ? "Salvar alterações" : "Salvar e usar", g.a, { primary: true, k: "st:save", act: "st-save", first: true });
  const actions = `<div class="actions">${next}${S.styleStep ? btn("Voltar", g.b, { k: "st:prev", act: "st-prev" }) : ""}${S.styleStep >= 1 ? btn("Ajuste avançado", null, { k: "st:adv", act: "st-adv" }) : ""}${S.styleStep === 4 ? btn("Copiar tema (JSON)", null, { k: "st:copy", act: "st-copy" }) : ""}</div>`;
  return `<div class="screen top-pad style">${crumb("Aparência", S.editingId ? "Editar estilo" : "Criar estilo")}${bar}
    <div class="st-cols"><div class="st-main"><h1>${esc(step.title)}</h1><p class="lead">${esc(step.text)}</p>${body}${actions}</div>
    <aside class="st-side"><span class="eyebrow">Pré-visualização</span>${previewHtml(d)}</aside></div></div>${hints([["a", "Escolher"], ["b", S.styleStep ? "Passo anterior" : "Sair"], ["lbrb", "Trocar passo"], ["menu", "Salvar"]])}`;
}

function styleAdvHtml(): string {
  const d = S.draft;
  if (!d) return styleHtml();
  const g = glyph();
  const grp = ADV_TABS[S.advTab].id;
  const rows = QUESTIONS.filter((x) => x.group === grp && !((x.id === "heroH" || x.id === "heroArt") && !d.layout.blocks.includes("hero"))).map((qq) => {
    const o = qq.opts(d)[currentIdx(qq)];
    return `<button class="f adv-row" data-k="adv:${qq.id}" data-do="st-adj" data-q="${qq.id}" data-adj="1"><span>${esc(qq.label)}</span><span class="val"><i>◀</i><b>${esc(o.label)}</b><i>▶</i></span></button>`;
  }).join("");
  const tabs = `<div class="chips adv-tabs">${ADV_TABS.map((t, i) => `<button class="f chip${i === S.advTab ? " on" : ""}" data-k="at:${i}" data-do="adv-tab" data-i="${i}"${i === S.advTab ? " data-first" : ""}>${t.name}</button>`).join("")}</div>`;
  return `<div class="screen top-pad style">${crumb("Aparência", "Ajuste avançado")}
    <div class="st-cols"><aside class="st-side big"><span class="eyebrow">Pré-visualização</span>${previewHtml(d)}<p class="dim">Tudo que você muda aparece aqui e no resto do app na hora.</p></aside>
    <div class="st-main">${tabs}<div class="adv-rows">${rows}</div>
    <div class="actions">${btn("Salvar tema", g.a, { primary: true, k: "adv:save", act: "st-save" })}${btn("Restaurar", g.x, { k: "adv:reset", act: "st-reset" })}${btn("Copiar tema (JSON)", null, { k: "adv:copy", act: "st-copy" })}</div></div></div></div>${hints([["lr", "Ajustar valor"], ["lbrb", "Trocar aba"], ["x", "Restaurar"], ["menu", "Salvar tema"], ["b", "Voltar"]])}`;
}

function saveStyle() {
  if (!S.draft) return;
  const t = cloneTheme(S.draft);
  const old = S.editingId ? THEMES.find((x) => x.id === S.editingId) : null;
  t.id = old?.id ?? `custom-${Date.now().toString(36)}`;
  t.name = old?.name ?? `Meu estilo ${THEMES.filter((x) => x.id.startsWith("custom-")).length + 1}`;
  const i = THEMES.findIndex((x) => x.id === t.id);
  if (i >= 0) THEMES[i] = t; else THEMES.push(t);
  S.themeIdx = THEMES.indexOf(t);
  S.accentIdx = 0;
  S.draft = null;
  const at = S.history.map((h) => h.screen).lastIndexOf("appearance");
  if (at >= 0) { S.history.length = at; S.screen = "appearance"; S.fk = ""; } else { S.history = []; S.screen = "appearance"; S.fk = ""; }
  applyTheme();
  toast(`${t.name} salvo e em uso`);
}

async function copyStyle() {
  if (!S.draft) return;
  try { await navigator.clipboard.writeText(exportTheme(S.draft)); toast("Tema copiado. Cole em um arquivo .json para compartilhar."); }
  catch { toast("Não foi possível copiar neste ambiente"); }
}

/** Atalhos do controle nas telas de criação de estilo. Retorna true se tratou. */
function styleAction(a: Action): boolean {
  if (S.screen === "style") {
    if (a === "b" && S.styleStep > 0) { S.styleStep--; S.fk = ""; render(true); return true; }
    if (a === "lb" || a === "rb") { S.styleStep = Math.max(0, Math.min(4, S.styleStep + (a === "rb" ? 1 : -1))); S.fk = ""; render(true); return true; }
    if (a === "menu") { saveStyle(); return true; }
  } else if (S.screen === "style-adv") {
    const el = focusedEl();
    if ((a === "left" || a === "right") && el?.dataset.adj) { adjust(el.dataset.q!, a === "right" ? 1 : -1); return true; }
    if (a === "lb" || a === "rb") { S.advTab = (S.advTab + (a === "rb" ? 1 : ADV_TABS.length - 1)) % ADV_TABS.length; S.fk = ""; render(); return true; }
    if (a === "x") { void doAction("st-reset", document.body); return true; }
    if (a === "menu") { saveStyle(); return true; }
  }
  return false;
}

// ---------- janelas e folhas ----------

function overlayHtml(): string {
  const g = glyph();
  if (S.overlay === "install") {
    const gm = S.installFor!;
    const libs = S.libs;
    const rec = libs.length ? libs.reduce((a, b) => ((b.freeBytes ?? 0) > (a.freeBytes ?? 0) ? b : a)).path : "";
    return `<div class="sheet" role="dialog" aria-label="Instalar ${esc(gm.title)}">
      <div class="sh-head"><div><h2>Instalar ${esc(gm.title)}</h2><p>Escolha a pasta da biblioteca. O Hub baixa direto, sem abrir o seletor da Steam.</p></div></div>
      <div class="folders">${libs.map((l, i) => `<button class="f folder${S.sheetSel === l.path ? " sel" : ""}" data-k="fo:${esc(l.path)}" data-do="pick-lib" data-p="${esc(l.path)}"${(S.sheetSel ? S.sheetSel === l.path : i === 0) ? " data-first" : ""}><b>${esc(l.path)}${l.path === rec && libs.length > 1 ? "<em>Mais espaço</em>" : ""}</b><small>${gb(l.freeBytes) ? `${gb(l.freeBytes)} livres` : "espaço livre desconhecido"}</small></button>`).join("")}</div>
      <div class="sh-actions">${btn(`Instalar em ${esc(S.sheetSel.split(/[\\/]/).filter(Boolean).pop() || "…")}`, g.a, { primary: true, k: "in:go", act: "install-go" })}
        ${btn(S.installPw ? `Senha: ${"•".repeat(Math.min(S.installPw.length, 12))}` : "Senha da Steam…", null, { k: "in:pw", act: "osk-open" })}
        ${btn("Cancelar", g.b, { k: "in:cancel", act: "close" })}<span class="grow"></span>
        <button class="f link" data-k="in:steam" data-do="install-steam">Deixar a Steam perguntar</button></div>
      <p class="sh-note">Primeira vez? A senha só é pedida uma vez e não é guardada. Aprove depois o login no app Steam do celular, se ele pedir.</p></div>`;
  }
  if (S.overlay === "osk") {
    const rows = ["1234567890", "qwertyuiop", "asdfghjkl-", "zxcvbnm._@", "!#$%&*+=?/"];
    const ch = (c: string) => (S.osk.shift ? c.toUpperCase() : c);
    return `<div class="dialog osk" role="dialog" aria-label="Digitar senha"><h2>Senha da Steam</h2>
      <div class="osk-val">${S.osk.value ? "•".repeat(S.osk.value.length) : "&nbsp;"}</div>
      <div class="osk-grid">${rows.join("").split("").map((c, i) => `<button type="button" class="f btn key" data-k="k:${i}" data-do="osk-key" data-k2="${esc(ch(c))}"${i === 0 ? " data-first" : ""}>${esc(ch(c))}</button>`).join("")}</div>
      <div class="row-actions">
        <button type="button" class="f btn" data-k="o:shift" data-do="osk-shift">${S.osk.shift ? "abc" : "ABC"} <kbd class="round">${g.y}</kbd></button>
        <button type="button" class="f btn" data-k="o:sp" data-do="osk-key" data-k2=" ">Espaço <kbd class="round">${g.x}</kbd></button>
        <button type="button" class="f btn" data-k="o:del" data-do="osk-del">Apagar <kbd class="round">${g.b}</kbd></button>
        <button type="button" class="f btn primary" data-k="o:ok" data-do="osk-ok">OK <kbd>${g.menu}</kbd></button>
        <button type="button" class="f btn" data-k="o:cancel" data-do="osk-cancel">Cancelar</button></div></div>`;
  }
  if (S.overlay === "confirm" && S.confirm) {
    const c = S.confirm;
    return `<div class="dialog narrow" role="alertdialog" aria-label="${esc(c.title)}"><h2>${esc(c.title)}</h2><p class="lead">${esc(c.text)}</p>
      <div class="row-actions">${btn("Cancelar", g.b, { primary: true, k: "c:no", act: "close", first: true })}${btn(esc(c.ok), null, { k: "c:ok", act: "confirm-ok", danger: !!c.danger })}</div></div>`;
  }
  if (S.overlay === "more") {
    const gm = game(S.gameId);
    const sid = gm?.id.startsWith("steam:") ? gm.id.slice(6) : null;
    return `<div class="dialog narrow" role="dialog" aria-label="Mais opções"><h2>${esc(gm?.title ?? "")}</h2><div class="col-actions">
      ${sid ? btn("Abrir na Comunidade Steam", null, { k: "m:web", act: "open-community", first: true, extra: `data-sid="${sid}"` }) : ""}
      ${gm && shortcutLocalId(gm) ? btn("Remover atalho", null, { k: "m:rm", act: "remove-shortcut", danger: true, first: !sid }) : ""}
      ${btn("Fechar", g.b, { k: "m:close", act: "close", first: !sid && !(gm && shortcutLocalId(gm)) })}</div></div>`;
  }
  if (S.overlay === "add") {
    return `<form class="dialog narrow" role="dialog" aria-label="Adicionar atalho" id="add-form"><h2>Adicionar atalho</h2>
      <label>Executável<span class="pick"><input class="f" data-k="ad:exe" name="exe" required placeholder="${isWindows ? "C:\\Jogos\\...\\jogo.exe" : "/home/voce/Jogos/.../jogo"}"><button type="button" class="f btn" data-k="ad:browse" data-do="browse" data-first>Procurar…</button></span></label>
      <label>Nome<input class="f" data-k="ad:title" name="title" required autocomplete="off" placeholder="Ex.: Age of Empires II"></label>
      <label>Argumentos (opcional)<input class="f" data-k="ad:args" name="args" autocomplete="off" placeholder="-windowed"></label>
      <label>Capa vertical (URL ou arquivo, opcional)<input class="f" data-k="ad:art" name="portrait" autocomplete="off"></label>
      <div class="row-actions"><button type="submit" class="f btn primary" data-k="ad:save">Salvar</button><button type="button" class="f btn" data-k="ad:cancel" data-do="close">Cancelar</button></div></form>`;
  }
  return "";
}

function renderOverlay() {
  const o = $("#overlay");
  o.className = S.overlay ? `open ${S.overlay}` : "";
  o.innerHTML = S.overlay ? overlayHtml() : "";
  if (!S.overlay) return;
  const f = document.getElementById("add-form");
  if (f) (f as HTMLFormElement).onsubmit = (e) => { e.preventDefault(); void saveShortcut(); };
  const first = o.querySelector<HTMLElement>(".f[data-first]") ?? o.querySelector<HTMLElement>(".f");
  if (S.overlayFk) {
    const keep = o.querySelector<HTMLElement>(`[data-k="${CSS.escape(S.overlayFk)}"]`);
    if (keep) { focusEl(keep, false); return; }
  }
  if (first) focusEl(first, false);
}

function openOverlay(o: Overlay) { sfx("open"); S.overlay = o; S.overlayFk = ""; renderOverlay(); }
function closeOverlay() {
  sfx("close");
  S.overlay = null;
  S.overlayFk = "";
  renderOverlay();
  restoreFocus();
}

// ---------- foco e navegação ----------

const rootEl = () => (S.overlay ? $("#overlay") : $("#app"));
const focusables = () => Array.from(rootEl().querySelectorAll<HTMLElement>(".f")).filter((e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled);

function focusEl(el: HTMLElement, smooth = true) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: smooth ? "smooth" : "auto" });
  if (S.overlay) S.overlayFk = el.dataset.k ?? ""; else S.fk = el.dataset.k ?? "";
  const gid = el.dataset.gid;
  const gm = gid ? game(gid) : null;
  if (gm && !S.overlay) {
    const u = gm.art.hero ?? gm.art.landscape;
    if (u) setBackgroundArt(S.api.imageUrl(u));
    if (S.screen === "home" && el.classList.contains("card")) updateHero(gm);
  }
}

/** No Início, o destaque acompanha o jogo em foco nas prateleiras. */
function updateHero(g: Game) {
  const set = (id: string, f: (e: HTMLElement) => void) => { const e = document.getElementById(id); if (e) f(e); };
  set("hero-title", (e) => { e.textContent = g.title; });
  set("hero-meta", (e) => { e.textContent = heroMeta(g); });
  set("hero-eyebrow", (e) => { e.textContent = g.installed ? (g.lastPlayed ? "Continuar jogando" : "Instalado neste PC") : "Na sua conta"; });
  set("hero-play", (e) => { e.dataset.gid = g.id; e.dataset.do = g.installed ? "play" : "install"; const k = e.querySelector("kbd"); e.replaceChildren(...(k ? [k] : []), document.createTextNode(g.installed ? "Jogar" : "Instalar")); });
  set("hero-open", (e) => { e.dataset.gid = g.id; });
}

function restoreFocus() {
  const r = $("#app");
  const el = (S.fk ? r.querySelector<HTMLElement>(`[data-k="${CSS.escape(S.fk)}"]`) : null) ?? r.querySelector<HTMLElement>(".f[data-first]") ?? r.querySelector<HTMLElement>(".f");
  if (el && !S.overlay) focusEl(el, false);
}

function move(dir: "up" | "down" | "left" | "right") {
  const items = focusables();
  const cur = items.find((e) => e === document.activeElement);
  if (!cur) { if (items[0]) focusEl(items[0]); return; }
  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  let best: HTMLElement | null = null, bestD = Infinity;
  for (const el of items) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
    const ok = dir === "up" ? dy < -8 : dir === "down" ? dy > 8 : dir === "left" ? dx < -8 : dx > 8;
    if (!ok) continue;
    const vertical = dir === "up" || dir === "down";
    const along = vertical ? Math.abs(dy) : Math.abs(dx);
    const across = vertical ? Math.abs(dx) : Math.abs(dy);
    const d = along + across * (vertical ? 2 : 6);
    if (d < bestD) { bestD = d; best = el; }
  }
  if (best) { focusEl(best); soundStep(best); } else soundBlocked();
}

let lastStep = 0, stepRun = 0, lastBlocked = 0;
/** Som de cada passo do foco. Passos seguidos sobem de tom; num estilo da tela de Sons, toca a prévia dele. */
function soundStep(el: HTMLElement) {
  const now = performance.now();
  stepRun = now - lastStep < 900 ? Math.min(stepRun + 1, 8) : 0;
  lastStep = now;
  if (el.dataset.pack && SND.preview) sfx("move", { pack: el.dataset.pack });
  else sfx("move", { pitch: Math.pow(2, (stepRun * SND.rise) / 100 / 12) });
}
function soundBlocked() {
  const now = performance.now();
  if (now - lastBlocked > 350) sfx("blocked");
  lastBlocked = now;
}

// ---------- navegação entre telas ----------

function pushHist() {
  S.history.push({ screen: S.screen, fk: S.fk, top: $(".screen")?.scrollTop ?? 0, game: S.gameId });
}

function go(screen: Screen, o: { push?: boolean; game?: string } = {}) {
  S.syncNote = "";
  S.testing = false;
  if (isStyle(S.screen) && !isStyle(screen)) discardDraft();
  if (S.screen === "steam" && screen !== "steam") qrStop();
  if (S.screen === "xbox" && screen !== "xbox") xboxStop();
  if (o.push) pushHist(); else if (MAIN.includes(screen)) S.history = [];
  if (o.game !== undefined) S.gameId = o.game;
  S.screen = screen;
  S.fk = "";
  if (screen === "steam") S.steamMode = "choose";
  render(true);
  if (screen === "install-settings") void loadLibs().then(() => { if (S.screen === "install-settings") render(); });
}

function back() {
  if (S.history.length > 0 || (!MAIN.includes(S.screen) && S.screen !== "onboarding")) sfx("back");
  S.syncNote = "";
  const to = S.history[S.history.length - 1]?.screen;
  if (isStyle(S.screen) && (!to || !isStyle(to))) discardDraft();
  const h = S.history.pop();
  if (h) {
    if (S.screen === "steam") qrStop();
    if (S.screen === "xbox") xboxStop();
    S.screen = h.screen; S.fk = h.fk; S.gameId = h.game;
    render();
    const sc = $(".screen"); if (sc) sc.scrollTop = h.top;
    restoreFocus();
    return;
  }
  if (!MAIN.includes(S.screen) && S.screen !== "onboarding") go(S.screen === "game" ? "library" : "settings");
}

function render(resetScroll = false) {
  const app = $("#app");
  const top = resetScroll ? 0 : app.querySelector(".screen")?.scrollTop ?? 0;
  app.dataset.screen = S.screen;
  app.innerHTML = screenHtml();
  const sc = app.querySelector(".screen"); if (sc) sc.scrollTop = top;
  if (!["home", "library", "game"].includes(S.screen)) clearBackgroundArt();
  if (!S.overlay) restoreFocus();
  tickClock();
  const f = document.getElementById("steam-form");
  if (f) (f as HTMLFormElement).onsubmit = (e) => { e.preventDefault(); void saveSteam(); };
  if (S.screen === "controls") void pollControls();
  if (S.screen === "game") { const gm = game(S.gameId); const u = gm && (gm.art.hero ?? gm.art.landscape); if (u) setBackgroundArt(S.api.imageUrl(u)); }
}

async function loadLibs() {
  S.libs = await S.api.steamLibraries().catch(() => []);
}

// ---------- ações ----------

async function play(g: Game) {
  const prof = S.gameProfiles[g.id] ?? "off";
  toast(prof === "off" ? `Abrindo ${g.title}…` : `Abrindo ${g.title} · ${profileName(prof)}`);
  try {
    await S.api.inputSetProfile(prof);
    await S.api.launch(g.id);
  } catch (e) {
    toast(`Não foi possível abrir: ${e}`);
  }
}

async function beginInstall(g: Game) {
  if (S.installs[g.id]) { go("downloads", { push: true }); return; }
  await loadLibs();
  if (steamConnected() && g.connector === "steam" && S.libs.length) {
    if (!S.askFolder && S.libs.some((l) => l.path === S.installLib)) { await startInstall(g, S.installLib); return; }
    S.installFor = g;
    S.sheetSel = S.libs.some((l) => l.path === S.installLib) ? S.installLib : S.libs.reduce((a, b) => ((b.freeBytes ?? 0) > (a.freeBytes ?? 0) ? b : a)).path;
    openOverlay("install");
    return;
  }
  await startInstall(g);
}

async function startInstall(g: Game, library?: string, password?: string) {
  toast(library ? `Instalando ${g.title} em ${library}…` : g.connector === "xbox" ? `Abrindo ${g.title} no app Xbox. Confirme a instalação lá.` : `Pedindo a instalação de ${g.title} à Steam…`);
  try {
    await S.api.install(g.id, library, password);
    if (library && library !== S.installLib) { S.installLib = library; saveSettings(); }
    S.installs[g.id] = { pct: null, since: Date.now(), msg: "" };
    render();
    void pollInstalls();
  } catch (e) { toast(`Não foi possível instalar: ${e}`); }
}

let installTimer = 0;
async function pollInstalls() {
  window.clearTimeout(installTimer);
  const ids = Object.keys(S.installs);
  if (!ids.length) return;
  let finished = false;
  for (const id of ids) {
    const p = await S.api.installProgress(id).catch(() => null);
    const gm = game(id);
    const title = gm?.title ?? "Jogo";
    if (p?.error) {
      delete S.installs[id]; finished = true;
      toast(`${title}: ${p.error}`);
      if (/senha/i.test(p.error) && gm && !S.overlay) void beginInstall(gm).then(() => toast("Digite a senha da Steam e instale de novo."));
    } else if (p?.installed) {
      delete S.installs[id]; finished = true;
      S.done.unshift({ id, title });
      sfx("done");
      toast(`${title} instalado!`);
    } else if (p?.started || p?.message) {
      const cur = S.installs[id];
      cur.msg = p.message ?? "";
      if (p.started) cur.pct = p.bytes_total ? Math.min(99, Math.floor((p.bytes_done / p.bytes_total) * 100)) : 0;
      const sel = (a: string) => document.querySelector<HTMLElement>(`[data-${a}="${CSS.escape(id)}"]`);
      const bar = sel("bar"); if (bar) bar.style.width = `${cur.pct ?? 0}%`;
      const pct = sel("pct"); if (pct) pct.textContent = cur.pct == null ? "…" : `${cur.pct}%`;
      const msg = sel("msg"); if (msg) msg.textContent = installLabel(id);
      document.querySelectorAll<HTMLElement>(`.card[data-gid="${CSS.escape(id)}"] .prog i`).forEach((e) => (e.style.width = `${cur.pct ?? 0}%`));
      document.querySelectorAll<HTMLElement>(`.card[data-gid="${CSS.escape(id)}"] .st`).forEach((e) => (e.textContent = cur.pct == null ? "…" : `${cur.pct}%`));
      const note = document.querySelector<HTMLElement>(".game .note"); if (note && S.screen === "game" && S.gameId === id) note.textContent = installLabel(id);
    } else if (Date.now() - S.installs[id].since > (gm?.connector === "xbox" ? 900_000 : 300_000)) {
      delete S.installs[id]; finished = true;
      toast(gm?.connector === "xbox" ? `O app Xbox não começou a instalar ${title}. Confirme a instalação na janela dele.` : `A Steam não começou a instalar ${title}. Confirme a janela dela, se ela abriu.`);
    }
  }
  if (finished) await refresh();
  installTimer = window.setTimeout(pollInstalls, 2000);
}

function applyTheme() {
  const t = theme();
  applyTokens(t, t.accents[S.accentIdx] ?? t.accents[0]);
  document.body.dataset.motion = S.motionOff ? "off" : "on";
  setBackground(t, S.motionOff);
  render();
  saveSettings();
}

function cycleProfile(id: string) {
  const ids = ["off", ...S.profiles.map((p) => p.id).filter((x) => x !== "off")];
  const next = ids[(ids.indexOf(S.gameProfiles[id] ?? "off") + 1) % ids.length];
  if (next === "off") delete S.gameProfiles[id]; else S.gameProfiles[id] = next;
  saveSettings();
  render();
}

function confirmDo(c: NonNullable<typeof S.confirm>) { S.confirm = c; openOverlay("confirm"); }

async function doAction(what: string, el: HTMLElement) {
  const gid = el.dataset.gid ?? "";
  const gm = gid ? game(gid) : null;
  if (!what.startsWith("snd-") && !what.startsWith("osk-") && what !== "back" && what !== "close") {
    if (el.getAttribute?.("role") === "switch") sfx(el.getAttribute("aria-checked") === "true" ? "off" : "on"); else sfx("select");
  }
  switch (what) {
    case "snd-pack": { const id = el.dataset.pack ?? ""; if (!PACKS[id]) break; SND.pack = id; saveSettings(); sfx("select"); S.fk = `sp:${id}`; render(); soundWave(); break; }
    case "snd-play": { sfx(el.dataset.ev as SoundEv); el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 180); break; }
    case "snd-toggle-on": { if (SND.on) { sfx("off"); SND.on = false; } else { SND.on = true; applyMaster(); sfx("on"); } applyMaster(); saveSettings(); render(); break; }
    case "snd-toggle-prev": SND.preview = !SND.preview; saveSettings(); render(); break;
    case "snd-param": break;
    case "go": go(el.dataset.to as Screen, { push: !!el.dataset.push }); break;
    case "back": back(); break;
    case "close": closeOverlay(); break;
    case "card":
      if (!gm) break;
      if (S.screen === "home" && gm.installed) void play(gm); else go("game", { push: true, game: gm.id });
      break;
    case "open-game": if (gm) go("game", { push: true, game: gm.id }); break;
    case "play": if (gm) void play(gm); break;
    case "install": if (gm) void beginInstall(gm); break;
    case "fav": if (gm) toggleFav(gm); break;
    case "filter": S.filter = el.dataset.v as Filter; S.fk = `f:${S.filter}`; render(); break;
    case "store": S.store = el.dataset.v ?? ""; S.fk = `s:${S.store || "all"}`; render(); break;
    case "sort": cycleSort(); break;
    case "clear-filters": S.filter = "all"; S.store = ""; render(); break;
    case "show-missing": S.filter = "missing"; go("library"); break;
    case "ob-after-connect": S.obStep = 2; back(); break;
    case "sync": {
      toast("Atualizando a biblioteca…"); await refresh();
      const msg = S.screen === "xbox" ? S.xbox?.message : S.steamWeb?.message;
      S.syncNote = msg ? `⚠ ${msg}` : `✓ Atualizado às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${S.games.length} jogos na biblioteca`;
      if (S.screen === "steam" || S.screen === "xbox") render(); else toast(msg ? `${msg}` : `${S.games.length} jogos na biblioteca`);
      break;
    }
    case "more-open": openOverlay("more"); break;
    case "open-community": void S.api.openUrl(`https://steamcommunity.com/app/${el.dataset.sid}`).catch(() => toast("Não foi possível abrir o link")); closeOverlay(); break;
    case "remove-shortcut": {
      const g2 = game(S.gameId);
      if (g2) confirmDo({ title: `Remover ${g2.title}?`, text: "O atalho some da biblioteca. O jogo em si não é apagado.", ok: "Remover", danger: true, run: async () => { await S.api.removeShortcut(shortcutLocalId(g2)!); S.history = []; go("library"); await refresh(); toast("Atalho removido"); } });
      break;
    }
    case "confirm-ok": { const c = S.confirm; closeOverlay(); S.confirm = null; await c?.run(); break; }
    case "cycle-profile": cycleProfile(gid); break;
    case "add-open": openOverlay("add"); break;
    case "browse": {
      const path = await S.api.pickExe();
      if (path) {
        const f = $<HTMLFormElement>("#add-form");
        (f.elements.namedItem("exe") as HTMLInputElement).value = path;
        const title = f.elements.namedItem("title") as HTMLInputElement;
        if (!title.value) title.value = path.split(/[\\/]/).pop()!.replace(/\.(exe|bat|lnk|url|sh|AppImage)$/i, "");
        const save = f.querySelector<HTMLElement>('[data-k="ad:save"]'); if (save) focusEl(save);
      }
      break;
    }
    case "theme": S.themeIdx = Number(el.dataset.i); S.accentIdx = 0; applyTheme(); break;
    case "accent": S.accentIdx = Number(el.dataset.i); applyTheme(); break;
    case "style-new": startStyle(false); break;
    case "style-edit": startStyle(true); break;
    case "theme-reset": confirmDo({ title: "Restaurar o visual padrão?", text: "Volta para o Palco e a cor de destaque original. Seus estilos próprios continuam na lista.", ok: "Restaurar", run: () => { S.themeIdx = Math.max(0, THEMES.findIndex((x) => x.id === "vitrine")); S.accentIdx = 0; applyTheme(); toast("Visual padrão restaurado"); } }); break;
    case "style-update": { const nb = newerBase(theme()); if (nb) confirmDo({ title: "Atualizar a base deste estilo?", text: `Troca o layout e as cores pelos do tema ${nb.name} atual. As mudanças que você fez neste estilo serão perdidas.`, ok: "Atualizar", danger: true, run: () => { const cur = theme(); const fresh = cloneTheme(nb); fresh.id = cur.id; fresh.name = cur.name; fresh.base = baseOf(nb); delete fresh.replaces; THEMES[S.themeIdx] = fresh; S.accentIdx = 0; applyTheme(); toast("Estilo atualizado"); } }); break; }
    case "style-del": confirmDo({ title: `Excluir ${theme().name}?`, text: "O estilo some desta lista. Não dá para desfazer.", ok: "Excluir", danger: true, run: () => { THEMES.splice(S.themeIdx, 1); S.themeIdx = 0; S.accentIdx = 0; applyTheme(); toast("Estilo excluído"); } }); break;
    case "st-base": { const i = Number(el.dataset.i); S.draftBaseIdx = i; const keep = S.draft!; S.draft = cloneTheme(THEMES[i]); S.draft.id = keep.id; S.draft.name = keep.name; S.draft.base = baseOf(THEMES[i]); delete S.draft.replaces; S.draftBase = cloneTheme(S.draft); refreshDraft(); break; }
    case "st-set": S.fk = el.dataset.k ?? ""; setQ(el.dataset.q!, Number(el.dataset.i)); break;
    case "st-adj": S.fk = el.dataset.k ?? ""; adjust(el.dataset.q!, 1); break;
    case "st-next": S.styleStep = Math.min(4, S.styleStep + 1); S.fk = ""; render(true); break;
    case "st-prev": S.styleStep = Math.max(0, S.styleStep - 1); S.fk = ""; render(true); break;
    case "st-adv": go("style-adv", { push: true }); break;
    case "adv-tab": S.advTab = Number(el.dataset.i); render(); break;
    case "st-reset": if (S.draftBase) { S.draft = cloneTheme(S.draftBase); refreshDraft(); toast("Voltou ao ponto de partida"); } break;
    case "st-save": saveStyle(); break;
    case "st-copy": await copyStyle(); break;
    case "toggle-motion": S.motionOff = !S.motionOff; applyTheme(); break;
    case "toggle-ask": S.askFolder = !S.askFolder; saveSettings(); render(); break;
    case "default-lib": S.installLib = el.dataset.p ?? ""; saveSettings(); render(); break;
    case "ctl-model": S.padModel = S.padModel === "auto" ? "playstation" : S.padModel === "playstation" ? "xbox" : "auto"; saveSettings(); render(); break;
    case "ctl-test": startTest(); break;
    case "ctl-test-exit": endTest(); break;
    case "set-profile": await S.api.inputSetProfile(el.dataset.profile!); void pollControls(); break;
    case "pick-pad": await S.api.inputSelectPad(Number(el.dataset.pad)); break;
    // instalar
    case "pick-lib": S.sheetSel = el.dataset.p ?? ""; S.overlayFk = "in:go"; renderOverlay(); break;
    case "install-go": {
      const g2 = S.installFor; const lib = S.sheetSel; const pw = S.installPw || undefined; S.installPw = "";
      closeOverlay();
      if (g2 && lib) await startInstall(g2, lib, pw);
      break;
    }
    case "install-steam": { const g2 = S.installFor; closeOverlay(); if (g2) await startInstall(g2); break; }
    // teclado na tela
    case "osk-open": S.osk = { value: S.installPw, shift: false }; openOverlay("osk"); break;
    case "osk-key": S.osk.value += el.dataset.k2 ?? ""; oskRefresh(); break;
    case "osk-del": S.osk.value = S.osk.value.slice(0, -1); oskRefresh(); break;
    case "osk-shift": S.osk.shift = !S.osk.shift; oskRefresh(); break;
    case "osk-ok": S.installPw = S.osk.value; openOverlay("install"); S.overlayFk = "in:pw"; renderOverlay(); break;
    case "osk-cancel": openOverlay("install"); S.overlayFk = "in:pw"; renderOverlay(); break;
    // Steam
    case "qr-start": await qrStart(); break;
    case "xbox-start": await xboxStart(); break;
    case "xbox-cancel": xboxStop(); render(); break;
    case "xbox-logout": confirmDo({ title: "Sair da conta Xbox?", text: "Os jogos da conta e o catálogo do Game Pass deixam de aparecer. Os instalados continuam.", ok: "Sair da conta", danger: true, run: async () => { await S.api.xboxLogout(); toast("Você saiu da conta Xbox"); await refresh(); } }); break;
    case "qr-cancel": qrStop(); S.steamMode = "choose"; render(); break;
    case "steam-key": qrStop(); S.steamMode = "key"; render(); break;
    case "steam-choose": S.steamMode = "choose"; render(); break;
    case "open-apikey": void S.api.openUrl("https://steamcommunity.com/dev/apikey").catch(() => toast("Abra steamcommunity.com/dev/apikey no navegador")); break;
    case "steam-logout": confirmDo({ title: "Sair da conta Steam?", text: "Os jogos não instalados deixam de aparecer. Você pode entrar de novo quando quiser.", ok: "Sair da conta", danger: true, run: async () => { await S.api.steamLogout(); toast("Você saiu da conta Steam"); await refresh(); } }); break;
    case "steam-disconnect": confirmDo({ title: "Remover a chave?", text: "Os jogos não instalados deixam de aparecer.", ok: "Remover", danger: true, run: async () => { await S.api.steamWebConfigure(null, null); await refresh(); } }); break;
    // primeira execução
    case "ob-next": if (S.obStep >= 3) { S.onboarded = true; saveSettings(); go("home"); } else { S.obStep++; S.fk = ""; render(); } break;
    case "ob-back": S.obStep = Math.max(0, S.obStep - 1); S.fk = ""; render(); break;
    case "onboarding": S.obStep = 0; S.history = []; go("onboarding"); break;
  }
}

function toggleFav(g: Game) {
  const i = S.favs.indexOf(g.id);
  if (i >= 0) S.favs.splice(i, 1); else S.favs.push(g.id);
  saveSettings();
  toast(i >= 0 ? `${g.title} saiu dos favoritos` : `${g.title} nos favoritos`);
  render();
}

function cycleSort() {
  S.sort = SORTS[(SORTS.findIndex((s) => s[0] === S.sort) + 1) % SORTS.length][0];
  S.fk = "sort";
  render();
}

function oskRefresh() { renderOverlay(); }

// ---------- Steam: QR e chave ----------

let qrTimer = 0;
async function qrStart() {
  try {
    const r = await S.api.steamQrStart();
    S.qr = { svg: r.svg, scanned: false, interval: r.intervalMs };
    S.fk = "";
    render();
    qrTimer = window.setTimeout(qrPoll, S.qr.interval);
  } catch (e) { toast(String(e)); }
}

async function qrPoll() {
  if (!S.qr || S.screen !== "steam") return;
  try {
    const r = await S.api.steamQrPoll();
    if (!S.qr) return;
    if (r.state === "done") {
      S.qr = null;
      toast("Conta conectada. Buscando sua biblioteca…");
      await refresh();
      const w = S.steamWeb;
      toast(w?.message ? `Steam: ${w.message}` : `${w?.owned ?? 0} jogos da sua conta Steam`);
      if (S.history.length) back(); else go("accounts");
      return;
    }
    S.qr.scanned = r.scanned;
    if (r.svg) { S.qr.svg = r.svg; const box = document.getElementById("qr-box"); if (box) box.innerHTML = r.svg; }
    const st = document.getElementById("qr-status");
    if (st) st.textContent = r.scanned ? "Código lido. Confirme no celular." : "Aguardando a leitura…";
    qrTimer = window.setTimeout(qrPoll, S.qr.interval);
  } catch (e) {
    S.qr = null;
    render();
    toast(String(e));
  }
}

function qrStop() {
  clearTimeout(qrTimer);
  if (S.qr) { S.qr = null; void S.api.steamQrCancel(); }
}

// ---------- Xbox: código de dispositivo ----------

let xboxTimer = 0;
async function xboxStart() {
  try {
    const r = await S.api.xboxLoginStart();
    S.xboxCode = { userCode: r.userCode, url: r.url, svg: r.svg, interval: r.intervalMs };
    S.fk = "";
    render();
    xboxTimer = window.setTimeout(xboxPoll, S.xboxCode.interval);
  } catch (e) { toast(String(e)); }
}

async function xboxPoll() {
  if (!S.xboxCode || S.screen !== "xbox") return;
  try {
    const r = await S.api.xboxLoginPoll();
    if (!S.xboxCode) return;
    if (r.state === "done") {
      S.xboxCode = null;
      toast("Conta conectada. Buscando sua biblioteca…");
      await refresh();
      toast(S.xbox?.message ? `Xbox: ${S.xbox.message}` : `${S.xbox?.owned ?? 0} jogos na conta, ${S.xbox?.catalog ?? 0} no Game Pass`);
      if (S.history.length) back(); else go("accounts");
      return;
    }
    xboxTimer = window.setTimeout(xboxPoll, S.xboxCode.interval);
  } catch (e) {
    S.xboxCode = null;
    render();
    toast(String(e));
  }
}

function xboxStop() {
  clearTimeout(xboxTimer);
  if (S.xboxCode) { S.xboxCode = null; void S.api.xboxLoginCancel(); }
}

async function saveSteam() {
  const f = $<HTMLFormElement>("#steam-form");
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  const key = v("key") || null;
  if (!key && !S.steamWeb?.hasKey) { toast("Cole a chave da Steam Web API"); return; }
  try {
    await S.api.steamWebConfigure(key ?? "__keep__", v("sid") || null);
  } catch (e) { toast(String(e)); return; }
  toast("Buscando sua biblioteca na Steam…");
  await refresh();
  const w = S.steamWeb;
  toast(w?.message ? `Steam: ${w.message}` : `${w?.owned ?? 0} jogos da sua conta Steam`);
  if (S.history.length) back(); else go("accounts");
}

async function saveShortcut() {
  const f = $<HTMLFormElement>("#add-form");
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  if (!v("title") || !v("exe")) { toast("Preencha nome e executável"); return; }
  try {
    await S.api.addShortcut({
      title: v("title"), exe: v("exe"),
      args: v("args") ? v("args").match(/"[^"]*"|\S+/g)!.map((a) => a.replace(/^"|"$/g, "")) : [],
      art: v("portrait") ? { portrait: v("portrait") } : {},
    });
    closeOverlay();
    toast(`${v("title")} adicionado`);
    await refresh();
  } catch (e) { toast(`Não foi possível salvar: ${e}`); }
}

// ---------- controles ----------

let ctlTimer = 0;
let lastPads = "";
async function pollControls() {
  clearTimeout(ctlTimer);
  if (S.screen !== "controls") return;
  // Durante o teste quem lê o controle é o testLoop, a cada quadro; aqui só espera.
  if (S.testing) { ctlTimer = window.setTimeout(pollControls, 250); return; }
  let st: InputStatus;
  try { st = await S.api.inputStatus(); } catch { return; }
  if (S.screen !== "controls") return;
  const padsKey = st.pads.map((p) => `${p.id}:${p.selected}`).join(",");
  const list = document.getElementById("ctl-pads");
  if (list && (padsKey !== lastPads || !list.querySelector(".ctl-item, p.dim:not(:only-child)"))) {
    lastPads = padsKey;
    const hadFocus = list.contains(document.activeElement);
    list.innerHTML = st.pads.length
      ? st.pads.map((p) => `<button class="f ctl-item${p.selected ? " on" : ""}" data-k="pad:${p.id}" data-do="pick-pad" data-pad="${p.id}"><b>${esc(p.name)}</b><small>${{ xbox: "Xbox", playstation: "PlayStation", nintendo: "Nintendo", generic: "Genérico" }[p.family]}${p.selected ? " · em uso" : ""}</small></button>`).join("")
      : `<p class="dim">Nenhum controle encontrado. Conecte por USB ou Bluetooth.</p>`;
    if (hadFocus) restoreFocus();
  }
  document.querySelectorAll<HTMLElement>("[data-profile]").forEach((b) => b.classList.toggle("on", b.dataset.profile === st.profile));
  if (!inTauri) st = browserPad(st);
  lastSt = st;
  const sel = st.pads.find((p) => p.selected) ?? st.pads[0];
  const fam: "none" | PadFamily = !sel ? "none" : sel.family === "playstation" ? "playstation" : "xbox";
  if (fam !== S.padSvc) {
    S.padSvc = fam;
    if (S.padModel === "auto" && padFamily() !== lastFam && !S.testing) { render(); return; }
  }
  lastFam = padFamily();
  applyPad();
  const d = document.getElementById("ctl-drivers");
  if (d) {
    const line = (label: string, c: { ok: boolean; message: string }) => `<span class="${c.ok ? "ok" : "bad"}">${c.ok ? "✓" : "✕"} ${label}: ${esc(c.message)}</span>`;
    d.innerHTML = [
      st.running ? "" : `<span class="bad">✕ Serviço de controles parado</span>`,
      line("Controle virtual", st.availability.virtualPad),
      line("Teclado e mouse", st.availability.keyboardMouse),
      st.error ? `<span class="bad">⚠ ${esc(st.error)}</span>` : "",
    ].filter(Boolean).join("");
  }
  ctlTimer = window.setTimeout(pollControls, 120);
}

// ---------- teste do controle ----------

const STD_BUTTONS = ["a", "b", "x", "y", "lb", "rb", "lt", "rt", "back", "start", "ls", "rs", "up", "down", "left", "right", "guide", "pad"];
/** No navegador não há serviço de entrada: o estado vem do controle de verdade (Gamepad API), nunca de simulação. */
function browserPad(st: InputStatus): InputStatus {
  const gp = navigator.getGamepads ? Array.from(navigator.getGamepads()).find((p) => p && p.connected) : null;
  const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : v);
  const pressed = gp ? STD_BUTTONS.filter((_, i) => gp.buttons[i]?.pressed && i !== 6 && i !== 7) : [];
  const state = { lx: dz(gp?.axes[0] ?? 0), ly: dz(gp?.axes[1] ?? 0), rx: dz(gp?.axes[2] ?? 0), ry: dz(gp?.axes[3] ?? 0), lt: gp?.buttons[6]?.value ?? 0, rt: gp?.buttons[7]?.value ?? 0 };
  return { ...st, pressed, state };
}

let lastSt: InputStatus | null = null;
let lastFam: PadFamily = "xbox";
const kbd = new Set<string>();
let lastBtn = "";
let prevDown = new Set<string>();
let holdSince = 0;
const HOLD_MS = 2000;

const TEST_KEYS: Record<string, string> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "a", " ": "a", Backspace: "b", Escape: "b",
  x: "x", y: "y", q: "lb", e: "rb", z: "lt", c: "rt", t: "start", m: "start", Tab: "back",
};
const BTN_NAMES: Record<PadFamily, Record<string, string>> = {
  playstation: { a: "Cruz", b: "Círculo", x: "Quadrado", y: "Triângulo", lb: "L1", rb: "R1", lt: "L2", rt: "R2", view: "Create", menu: "Options", guide: "Botão PS", pad: "Touchpad", ls: "L3", rs: "R3" },
  xbox: { a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", lt: "LT", rt: "RT", view: "View", menu: "Menu", guide: "Xbox", ls: "Analógico esquerdo", rs: "Analógico direito" },
};
const DIRS: Record<string, string> = { up: "Direcional ↑", down: "Direcional ↓", left: "Direcional ←", right: "Direcional →" };

function applyPad() {
  const st = lastSt;
  const pressed = new Set<string>([...(st?.pressed ?? []), ...kbd]);
  const state = st?.state ?? { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
  const lt = Math.max(state.lt, kbd.has("lt") ? 1 : 0), rt = Math.max(state.rt, kbd.has("rt") ? 1 : 0);
  if (lt > 0.5) pressed.add("lt");
  if (rt > 0.5) pressed.add("rt");
  updatePad(document, { pressed: [...pressed], lx: state.lx, ly: state.ly, rx: state.rx, ry: state.ry, lt, rt });
  if (!S.testing) return;
  const names = BTN_NAMES[padFamily()];
  const alias: Record<string, string> = { back: "view", start: "menu" };
  const now = new Set([...pressed].map((p) => alias[p] ?? p));
  for (const b of now) if (!prevDown.has(b)) lastBtn = DIRS[b] ?? names[b] ?? b.toUpperCase();
  prevDown = now;
  const set = (id: string, t: string) => { const e = document.getElementById(id); if (e) e.textContent = t; };
  set("ct-last", lastBtn || "Aperte algum botão");
  const lbl = padFamily() === "playstation" ? ["L2", "R2"] : ["LT", "RT"];
  set("ct-trg", `${lbl[0]} ${Math.round(lt * 100)}%   ${lbl[1]} ${Math.round(rt * 100)}%`);
  const dot = (id: string, x: number, y: number) => { const e = document.getElementById(id); if (e) e.style.transform = `translate(${x * 34}px, ${y * 34}px)`; };
  dot("ct-ls", state.lx, state.ly);
  dot("ct-rs", state.rx, state.ry);
}

function startTest() {
  (document.activeElement as HTMLElement | null)?.blur();
  S.testing = true; lastBtn = ""; prevDown = new Set(); holdSince = 0; kbd.clear();
  render();
  requestAnimationFrame(testLoop);
}
function endTest() {
  if (!S.testing) return;
  S.testing = false; kbd.clear(); holdSince = 0;
  render();
  toast("Teste encerrado");
}
/** Segurar o botão de voltar por 2 segundos encerra o teste, no controle ou no teclado. */
let sampling = false;
/** Lê o estado do controle uma vez por quadro (~60 Hz), sem empilhar chamadas se o serviço demorar. */
function sampleTest() {
  if (!inTauri) { if (lastSt) { lastSt = browserPad(lastSt); applyPad(); } return; }
  if (sampling) return;
  sampling = true;
  S.api.inputStatus().then((st) => { sampling = false; if (S.testing) { lastSt = st; applyPad(); } }).catch(() => { sampling = false; });
}
function testLoop(ts: number) {
  if (!S.testing) return;
  sampleTest();
  const gp = navigator.getGamepads ? Array.from(navigator.getGamepads()).find((p) => p && p.connected) : null;
  const held = kbd.has("b") || !!lastSt?.pressed.includes("b") || !!gp?.buttons[1]?.pressed;
  if (held) holdSince ||= ts; else holdSince = 0;
  const p = holdSince ? Math.min(1, (ts - holdSince) / HOLD_MS) : 0;
  const bar = document.getElementById("ct-hold");
  if (bar) bar.style.width = `${Math.round(p * 100)}%`;
  if (p >= 1) { endTest(); return; }
  requestAnimationFrame(testLoop);
}
window.addEventListener("keydown", (e) => {
  if (!S.testing) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const k = TEST_KEYS[e.key] ?? TEST_KEYS[e.key.toLowerCase()];
  if (k) { kbd.add(k); applyPad(); }
}, true);
window.addEventListener("keyup", (e) => {
  if (!S.testing) return;
  const k = TEST_KEYS[e.key] ?? TEST_KEYS[e.key.toLowerCase()];
  if (k) { kbd.delete(k); applyPad(); }
}, true);

// ---------- entrada ----------

window.addEventListener("keydown", (e) => {
  if (S.overlay !== "osk" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1 && e.key !== " ") {
    e.preventDefault(); e.stopImmediatePropagation();
    S.osk.value += e.key; oskRefresh();
  } else if (e.key === "Backspace") {
    e.preventDefault(); e.stopImmediatePropagation();
    S.osk.value = S.osk.value.slice(0, -1); oskRefresh();
  }
}, true);

const focusedEl = () => document.activeElement as HTMLElement | null;
const click = () => { const el = focusedEl(); if (el?.classList.contains("sn-slider")) { sampleParam(el.dataset.p ?? ""); return; } if (el && (el.tagName === "BUTTON" || el.tagName === "SUMMARY" || el.tagName === "A")) el.click(); };
const fgame = () => { const id = focusedEl()?.dataset.gid; return id ? game(id) : null; };

function onAction(a: Action) {
  if (S.overlay === "osk") {
    if (a === "up" || a === "down" || a === "left" || a === "right") move(a);
    else if (a === "a") click();
    else if (a === "b") void doAction("osk-del", document.body);
    else if (a === "y") void doAction("osk-shift", document.body);
    else if (a === "x") void doAction("osk-key", Object.assign(document.createElement("i"), { dataset: { k2: " " } }) as HTMLElement);
    else if (a === "menu") void doAction("osk-ok", document.body);
    return;
  }
  if (S.overlay) {
    if (a === "b") { if (S.overlay === "install" || S.overlay === "confirm" || S.overlay === "more" || S.overlay === "add") closeOverlay(); }
    else if (a === "up" || a === "down" || a === "left" || a === "right") move(a);
    else if (a === "a") click();
    return;
  }
  if (isStyle(S.screen) && styleAction(a)) return;
  if ((a === "left" || a === "right") && S.screen === "sounds") {
    const sl = focusedEl();
    if (sl?.classList.contains("sn-slider")) { adjustSlider(sl, a === "right" ? 1 : -1); return; }
  }
  switch (a) {
    case "up": case "down": case "left": case "right": move(a); return;
    case "a": click(); return;
    case "b": back(); return;
    case "lb": case "rb": {
      if (!MAIN.includes(S.screen) && S.screen !== "game") return;
      const cur = S.screen === "game" ? 1 : MAIN.indexOf(S.screen);
      sfx("tab");
      go(MAIN[(cur + (a === "rb" ? 1 : MAIN.length - 1)) % MAIN.length]);
      return;
    }
    case "menu": if (S.screen !== "onboarding") go("settings"); return;
    case "view": void doAction("sync", document.body); return;
    case "y": {
      const g = fgame() ?? (S.screen === "game" ? game(S.gameId) : null);
      if (!g) return;
      if (S.screen === "home") go("game", { push: true, game: g.id });
      else toggleFav(g);
      return;
    }
    case "x":
      if (S.screen === "library") cycleSort();
      else if (S.screen === "game") openOverlay("more");
      return;
  }
}

for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, resumeAudio, { capture: true });
document.addEventListener("click", (e) => {
  const sl = (e.target as HTMLElement).closest<HTMLElement>(".sn-slider");
  if (sl) {
    const d = paramDef(sl.dataset.p ?? "");
    const tr = sl.querySelector<HTMLElement>(".tr");
    if (d && tr) { const r = tr.getBoundingClientRect(); const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); setParam(d.key, Math.round((d.min + f * (d.max - d.min)) / d.step) * d.step); }
    return;
  }
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-do]");
  if (el) void doAction(el.dataset.do!, el);
});

function tickClock() {
  const c = document.getElementById("clock");
  if (c) c.textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export async function start() {
  // Imagem que não carrega some e deixa aparecer o cartão de fallback.
  // (Listener global porque a CSP bloqueia onerror inline.)
  document.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement && !e.target.classList.contains("blur")) e.target.remove(); }, true);
  S.api = await api;
  const saved = await S.api.loadSettings().catch(() => ({}) as Record<string, unknown>);
  if (Array.isArray(saved.customThemes)) for (const c of saved.customThemes) if (isTheme(c) && c.id.startsWith("custom-") && !THEMES.some((t) => t.id === c.id)) THEMES.push(c);
  const ti = THEMES.findIndex((t) => t.id === saved.theme || t.id === resolveBuiltin(saved.theme)?.id);
  if (saved.designV === DESIGN_V) { if (ti >= 0) S.themeIdx = ti; }
  else {
    S.themeIdx = Math.max(0, THEMES.findIndex((t) => t.id === "vitrine"));
    migratedDesign = typeof saved.theme === "string" && saved.theme !== "vitrine";
  }
  if (typeof saved.accent === "number" && saved.designV === DESIGN_V) S.accentIdx = Math.min(saved.accent, theme().accents.length - 1);
  loadSound(saved.sound);
  if (typeof saved.installLib === "string") S.installLib = saved.installLib;
  if (typeof saved.askFolder === "boolean") S.askFolder = saved.askFolder;
  if (typeof saved.motionOff === "boolean") S.motionOff = saved.motionOff;
  if (saved.padModel === "playstation" || saved.padModel === "xbox") S.padModel = saved.padModel;
  if (typeof saved.onboarded === "boolean") S.onboarded = saved.onboarded;
  if (Array.isArray(saved.favs)) S.favs = saved.favs as string[];
  if (saved.gameProfiles && typeof saved.gameProfiles === "object") S.gameProfiles = saved.gameProfiles as Record<string, string>;
  S.profiles = await S.api.inputProfiles().catch(() => []);
  S.api.onReturnToHub(() => { if (S.overlay) closeOverlay(); toast("De volta ao Hub"); void refresh(); });
  applyTokensNow();
  if (!S.onboarded) S.screen = "onboarding";
  render(true);
  startInput({
    onAction: (a) => { resumeAudio(); if (!S.testing) onAction(a); },
    onPadChange: (kind) => { if (kind !== "none" && S.pad === "none") sfx("connect"); S.pad = kind; if (!S.overlay && S.screen !== "controls") render(); },
  });
  setInterval(tickClock, 10_000);
  let last = 0;
  window.addEventListener("focus", () => { if (Date.now() - last > 5000) { last = Date.now(); void refresh(); } });
  await refresh();
  tickClock();
  saveSettings();
  const stale = THEMES.find((x) => newerBase(x));
  if (stale && !migratedDesign) toast(`O tema base de "${stale.name}" foi atualizado. Veja em Ajustes, Aparência`);
  if (migratedDesign) toast("Visual atualizado para o Palco. Outros temas continuam em Ajustes, Aparência");
}

function applyTokensNow() {
  const t = theme();
  applyTokens(t, t.accents[S.accentIdx] ?? t.accents[0]);
  document.body.dataset.motion = S.motionOff ? "off" : "on";
  setBackground(t, S.motionOff);
}
