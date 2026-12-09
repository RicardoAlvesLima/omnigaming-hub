// SPDX-License-Identifier: GPL-3.0-or-later
//
// Tela principal (base: Vitrine). Tudo que aparece vem do tema ativo:
// blocos, abas, prateleiras, formato dos cartões e animações.

import { api, isWindows, shortcutLocalId, type Api } from "./api";
import { setBackground, setBackgroundArt } from "./background";
import { GLYPHS, startInput, type Action, type PadKind } from "./input";
import { applyTokens, THEMES, type Source, type Theme } from "./theme";
import type { ConnectorStatus, Game, InputProfile, InputStatus, SteamWebStatus } from "./types";

const ADD_ID = "__add_shortcut";
const STEAM_ID = "__steam_account";
const isPseudo = (g: Game | null) => !!g && (g.id === ADD_ID || g.id === STEAM_ID);
type Overlay = null | "theme" | "details" | "add" | "controls" | "steam" | "install" | "osk";

interface Row { label: string; items: Game[] }

const S = {
  api: null as unknown as Api,
  games: [] as Game[],
  connectors: [] as ConnectorStatus[],
  installFor: null as Game | null,
  installPw: "",
  osk: { value: "", shift: false },
  libs: [] as string[],
  installLib: "",
  installs: {} as Record<string, { pct: number | null; since: number; msg: string }>,
  themeIdx: 0,
  accentIdx: 0,
  tab: 0,
  row: 0,
  col: 0,
  rows: [] as Row[],
  overlay: null as Overlay,
  overlayFocus: 0,
  pad: "none" as PadKind,
  profiles: [] as InputProfile[],
  /** Perfil de controle escolhido para cada jogo (id do jogo -> id do perfil). */
  gameProfiles: {} as Record<string, string>,
  steamWeb: null as SteamWebStatus | null,
  /** Login por QR em andamento. */
  qr: null as null | { svg: string; scanned: boolean; interval: number },
};

const steamConnected = () => !!(S.steamWeb?.hasKey || S.steamWeb?.loggedIn);
const profileName = (id: string) => S.profiles.find((p) => p.id === id)?.name ?? id;
const saveSettings = () =>
  void S.api.saveSettings({ theme: theme().id, accent: S.accentIdx, gameProfiles: S.gameProfiles, installLib: S.installLib });

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const theme = (): Theme => THEMES[S.themeIdx];
const glyph = () => GLYPHS[S.pad === "playstation" ? "playstation" : "xbox"];

// ---------- dados ----------

function sourceGames(source: Source, limit?: number): Game[] {
  let list: Game[];
  if (source === "recent") list = S.games.filter((g) => g.lastPlayed).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
  else if (source === "installed") list = S.games.filter((g) => g.installed);
  else if (source === "notInstalled") list = S.games.filter((g) => !g.installed);
  else if (source === "all") list = S.games;
  else list = S.games.filter((g) => g.connector === source.slice("connector:".length));
  list = limit ? list.slice(0, limit) : list;
  if (source === "connector:steam" || (source === "notInstalled" && !steamConnected())) {
    const label = steamConnected() ? "Conta Steam" : "Ver biblioteca completa";
    const card: Game = { id: STEAM_ID, connector: "steam", sourceLabel: "Steam", title: label, installed: true, art: {} };
    // Sem conta conectada, o convite vem primeiro; depois, vira um atalho discreto no fim.
    list = steamConnected() ? [...list, card] : [card, ...list];
  }
  if (source === "connector:shortcut") {
    list = [...list, { id: ADD_ID, connector: "shortcut", sourceLabel: "Atalho", title: "Adicionar atalho", installed: true, art: {} }];
  }
  return list;
}

function buildRows() {
  const tab = theme().tabs[S.tab] ?? theme().tabs[0];
  S.rows = tab.rows.map((r) => ({ label: r.label, items: sourceGames(r.source, r.limit) })).filter((r) => r.items.length);
  S.row = Math.min(S.row, Math.max(0, S.rows.length - 1));
  S.col = Math.min(S.col, Math.max(0, (S.rows[S.row]?.items.length ?? 1) - 1));
}

const focused = (): Game | null => S.rows[S.row]?.items[S.col] ?? null;

async function refresh() {
  try {
    const [snap, web] = await Promise.all([S.api.refresh(), S.api.steamWebStatus().catch(() => null)]);
    S.steamWeb = web;
    const keep = focused()?.id;
    S.games = snap.games;
    S.connectors = snap.connectors;
    buildRows();
    if (keep) {
      const r = S.rows.findIndex((row) => row.items.some((g) => g.id === keep));
      if (r >= 0) { S.row = r; S.col = S.rows[r].items.findIndex((g) => g.id === keep); }
    }
    render();
  } catch (e) {
    toast(`Erro ao ler a biblioteca: ${e}`);
  }
}

// ---------- formatação ----------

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

function img(url: string | null | undefined, cls: string): string {
  if (!url) return "";
  return `<img class="${cls}" src="${esc(S.api.imageUrl(url))}" alt="" loading="lazy">`;
}

// ---------- render ----------

function render() {
  const t = theme();
  const app = $("#app");
  app.dataset.blocks = t.layout.blocks.join(" ");
  app.innerHTML = t.layout.blocks.map((b) => BLOCKS[b]()).join("");
  bindPointer();
  update();
  renderOverlay();
  tickClock();
}

const BLOCKS: Record<string, () => string> = {
  header: () => {
    const g = glyph();
    const tabs = theme().tabs;
    const status = S.connectors.filter((c) => c.message).map((c) => `${c.label}: ${c.message}`).join(" · ");
    return `<header class="hd">
      <div class="brand">OmniGaming Hub</div>
      <nav class="tabs">${tabs.length > 1 ? `<kbd>${g.lb}</kbd>` : ""}${tabs
        .map((tb, i) => `<span class="tab${i === S.tab ? " on" : ""}" data-tab="${i}">${esc(tb.name)}</span>`)
        .join("")}${tabs.length > 1 ? `<kbd>${g.rb}</kbd>` : ""}</nav>
      <div class="status">
        ${status ? `<span class="warn" title="${esc(status)}">⚠ ${esc(status)}</span>` : ""}
        <span>${S.pad === "none" ? "Sem controle" : S.pad === "playstation" ? "DualSense conectado" : "Controle conectado"}</span>
        <span class="pill" data-open="theme"><kbd>${g.menu}</kbd> Temas</span>
        <span class="clock" id="clock"></span>
      </div>
    </header>`;
  },
  hero: () => `<section class="hero" id="hero"></section>`,
  shelves: () => `<section class="shelves"><div class="shelf-wrap" id="shelf-wrap">${S.rows
    .map(
      (r, ri) => `<div class="row" data-row="${ri}">
        ${theme().layout.shelves.labels ? `<h2>${esc(r.label)}</h2>` : ""}
        <div class="track">${r.items.map((g, ci) => card(g, ri, ci)).join("")}</div>
      </div>`,
    )
    .join("")}${S.rows.length ? "" : emptyState()}</div></section>`,
  footer: () => {
    const g = glyph();
    return `<footer class="ft">
      <span><kbd class="round">${g.a}</kbd>Jogar</span>
      <span><kbd class="round">${g.y}</kbd>Detalhes</span>
      ${theme().tabs.length > 1 ? `<span><kbd>${g.lb} ${g.rb}</kbd>Trocar aba</span>` : ""}
      <span><kbd>${g.menu}</kbd>Temas</span>
      <span><kbd class="round">${g.x}</kbd>Controles</span>
      <span class="dim">${S.games.length} ${S.games.length === 1 ? "jogo" : "jogos"} · ${S.connectors.filter((c) => c.ok).map((c) => c.label).join(", ")}</span>
    </footer>`;
  },
};

function emptyState() {
  return `<div class="empty"><h2>Nenhum jogo encontrado</h2><p>Instale a Steam ou adicione um atalho na aba Biblioteca.</p></div>`;
}

function card(g: Game, ri: number, ci: number): string {
  if (g.id === ADD_ID) {
    return `<button class="card add" data-r="${ri}" data-c="${ci}" aria-label="Adicionar atalho"><span class="plus">+</span><span class="label">Adicionar atalho</span></button>`;
  }
  if (g.id === STEAM_ID) {
    return `<button class="card add" data-r="${ri}" data-c="${ci}" aria-label="${esc(g.title)}"><span class="plus">${steamConnected() ? "⚙" : "☁"}</span><span class="label">${esc(g.title)}</span></button>`;
  }
  const kind = theme().layout.shelves.card;
  const art = kind === "portrait" ? g.art.portrait : g.art.landscape;
  return `<button class="card${g.installed ? "" : " ghost"}" data-id="${esc(g.id)}" data-r="${ri}" data-c="${ci}" aria-label="${esc(g.title)}" style="--h:${hue(g.id)}">
    <span class="fallback">${esc(initials(g.title))}</span>
    ${img(art, "art")}
    <span class="badge">${esc(g.sourceLabel)}</span>
    <span class="label">${esc(g.title)}</span>
    ${S.installs[g.id] ? `<span class="prog"><i style="width:${S.installs[g.id].pct ?? 0}%"></i></span>` : ""}
  </button>`;
}

/** Atualiza só o que muda com o foco, sem recriar a tela. */
function update() {
  document.querySelectorAll(".card.focus").forEach((e) => e.classList.remove("focus"));
  document.querySelectorAll(".row").forEach((e) => e.classList.toggle("on", Number((e as HTMLElement).dataset.row) === S.row));
  const rowEl = document.querySelector<HTMLElement>(`.row[data-row="${S.row}"]`);
  const wrap = document.getElementById("shelf-wrap");
  if (rowEl && wrap) {
    wrap.style.transform = `translateY(${-rowEl.offsetTop}px)`;
    const cardEl = rowEl.querySelector<HTMLElement>(`.card[data-c="${S.col}"]`);
    cardEl?.classList.add("focus");
    const track = rowEl.querySelector<HTMLElement>(".track")!;
    const step = theme().layout.shelves.cardWidth + theme().layout.shelves.gap;
    const room = track.parentElement!.clientWidth - 128 - step * 0.6;
    track.style.transform = `translateX(${-Math.max(0, (S.col + 1) * step - room)}px)`;
  }
  updateHero();
  const g = focused();
  setBackgroundArt(g && !isPseudo(g) ? (g.art.hero ?? g.art.landscape ? S.api.imageUrl((g.art.hero ?? g.art.landscape)!) : null) : null);
}

// Imagens já carregadas (ou que falharam), para trocar sem piscar.
const loaded = new Map<string, boolean>();
function preload(url: string): Promise<boolean> {
  const known = loaded.get(url);
  if (known !== undefined) return Promise.resolve(known);
  return new Promise((done) => {
    const im = new Image();
    im.onload = () => { loaded.set(url, true); done(true); };
    im.onerror = () => { loaded.set(url, false); done(false); };
    im.src = url;
  });
}

let heroToken = 0;
/**
 * O destaque é montado uma vez por render() e aqui só trocamos textos e imagens.
 * Imagem nova só entra depois de carregada, com fade cruzado entre duas camadas:
 * recriar o HTML a cada movimento fazia a tela piscar.
 */
function updateHero() {
  const hero = document.getElementById("hero");
  if (!hero) return;
  if (!hero.firstElementChild) {
    hero.innerHTML = `
      <div class="hero-art"><span class="fallback"></span><img class="layer" alt=""><img class="layer" alt=""></div>
      <div class="info">
        <div class="meta"><span class="src"></span><span class="when"></span></div>
        <div class="title-slot"><img class="logo" alt=""><h1></h1></div>
        <p class="desc"></p>
        <div class="actions">
          <button class="btn primary" data-act="a"><kbd class="round"></kbd><span class="lbl"></span></button>
          <button class="btn second" data-act="y"><kbd class="round"></kbd>Detalhes</button>
        </div>
      </div>`;
  }
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => hero.querySelector<T>(sel)!;
  const g = focused();
  const gl = glyph();
  const L = theme().layout.hero;
  const isAdd = !g || isPseudo(g);
  const isSteam = g?.id === STEAM_ID;
  const token = ++heroToken;

  hero.classList.toggle("no-game", isAdd);
  q(".src").textContent = isAdd ? "" : g!.sourceLabel;
  q(".when").textContent = isAdd ? "" : [ago(g!.lastPlayed), hours(g!.playtimeMinutes)].filter(Boolean).join(" · ");
  q("h1").textContent = !g ? "OmniGaming Hub" : isSteam ? "Biblioteca da Steam" : g.title;
  const desc = !g ? "Sua biblioteca aparece aqui."
    : isSteam ? (steamConnected() ? `Biblioteca da conta conectada: ${S.steamWeb?.owned ?? 0} jogos. Gerencie ou desconecte aqui.` : "Mostre também os jogos que você tem na Steam mas não instalou. Entre com o QR code do app da Steam ou use uma chave da Web API.")
    : isAdd ? "Coloque qualquer jogo ou emulador na sua biblioteca, mesmo fora de uma loja."
    : g.installed ? ["Instalado", gb(g.sizeBytes)].filter(Boolean).join(" · ")
      : S.installs[g.id] ? installText(g.id) : "Não instalado · aperte para instalar";
  q(".desc").textContent = desc;
  q(".desc").hidden = !isAdd && !L.showDescription;
  q(".actions").hidden = !g;
  q(".primary kbd").textContent = gl.a;
  q(".second kbd").textContent = gl.y;
  q(".second").hidden = isAdd;
  q(".lbl").textContent = isSteam ? (steamConnected() ? "Gerenciar" : "Conectar") : isAdd ? "Adicionar" : !g!.installed ? "Instalar" : S.tab === 0 && S.row === 0 && g!.lastPlayed ? "Continuar" : "Jogar";

  // arte
  const art = q(".hero-art");
  art.style.setProperty("--h", String(g ? hue(g.id) : 210));
  q(".hero-art .fallback").textContent = g && !isAdd ? initials(g.title) : isSteam ? "☁" : "+";
  const raw = isAdd ? null : L.art === "hero" ? g!.art.hero ?? g!.art.landscape : g!.art.landscape;
  const url = raw ? S.api.imageUrl(raw) : null;
  const layers = art.querySelectorAll<HTMLImageElement>("img.layer");
  const shown = Array.from(layers).find((l) => l.classList.contains("on"));
  if (!url) layers.forEach((l) => l.classList.remove("on"));
  else if (shown?.dataset.src !== url) {
    void preload(url).then((ok) => {
      if (token !== heroToken) return; // o foco já mudou de novo
      const next = Array.from(layers).find((l) => l !== shown)!;
      if (!ok) { layers.forEach((l) => l.classList.remove("on")); return; }
      next.dataset.src = url;
      next.src = url;
      next.classList.add("on");
      shown?.classList.remove("on");
    });
  }

  // logo: só aparece se carregar; enquanto isso, o título em texto fica no lugar
  const logo = q<HTMLImageElement>("img.logo");
  const logoUrl = !isAdd && g!.art.logo ? S.api.imageUrl(g!.art.logo) : null;
  const showLogo = (on: boolean) => { hero.classList.toggle("has-logo", on); };
  if (!logoUrl) showLogo(false);
  else if (loaded.get(logoUrl)) { logo.src = logoUrl; showLogo(true); }
  else {
    showLogo(false);
    void preload(logoUrl).then((ok) => {
      if (token !== heroToken || !ok) return;
      logo.src = logoUrl;
      showLogo(true);
    });
  }
}

// ---------- overlays ----------

function renderOverlay() {
  const o = $("#overlay");
  o.className = S.overlay ? "open" : "";
  if (!S.overlay) { o.innerHTML = ""; return; }
  const gl = glyph();
  if (S.overlay === "theme") {
    const t = theme();
    o.innerHTML = `<div class="dialog" role="dialog" aria-label="Personalizar tema">
      <div class="dlg-head"><h2>Personalizar tema</h2><span>← → tema · ↑ ↓ cor de destaque</span></div>
      <div class="themes">${THEMES.map(
        (x, i) => `<button class="theme-card${i === S.themeIdx ? " on" : ""}" data-theme="${i}" style="background:${x.tokens.panel};color:${x.tokens.text}">
          <span class="mini" style="background:${x.tokens.bg}">${miniLayout(x)}</span>
          <b>${esc(x.name)}</b><small>${describe(x)}</small></button>`,
      ).join("")}</div>
      <div class="accents"><span>Cor de destaque</span>${t.accents
        .map((a, i) => `<button class="swatch${i === S.accentIdx ? " on" : ""}" data-accent="${i}" style="background:${a.c}" aria-label="${esc(a.name)}"></button>`)
        .join("")}<span class="dim push"><kbd class="round">${gl.b}</kbd> Fechar</span></div>
    </div>`;
  } else if (S.overlay === "details") {
    const g = focused()!;
    const lines = [
      ["Origem", g.sourceLabel],
      ["Último acesso", ago(g.lastPlayed) ?? "Nunca"],
      ["Tempo de jogo", hours(g.playtimeMinutes) ?? "Sem registro"],
      ["Tamanho", gb(g.sizeBytes) ?? "Desconhecido"],
      ["Situação", g.installed ? "Instalado" : "Não instalado"],
    ];
    o.innerHTML = `<div class="dialog narrow" role="dialog" aria-label="Detalhes">
      <h2>${esc(g.title)}</h2>
      <dl>${lines.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      <div class="col-actions">
        <button class="btn primary nav" data-do="play">${g.installed ? "Jogar" : "Instalar"}</button>
        <button class="btn nav" data-do="cycle-profile">Controle neste jogo: ${esc(profileName(S.gameProfiles[g.id] ?? "off"))}</button>
        ${shortcutLocalId(g) ? `<button class="btn nav" data-do="remove">Remover atalho</button>` : ""}
        <button class="btn nav" data-do="close">Voltar</button>
      </div></div>`;
  } else if (S.overlay === "controls") {
    o.innerHTML = `<div class="dialog" role="dialog" aria-label="Controles">
      <div class="dlg-head"><h2>Controles</h2><span><kbd class="round">${gl.b}</kbd> Fechar</span></div>
      <div class="ctl-grid">
        <section><h3>Conectados</h3><div class="ctl-list" id="ctl-pads"></div></section>
        <section><h3>Modo agora <small class="dim">(para testar; cada jogo tem o seu em Detalhes)</small></h3>
          <div class="ctl-list">${S.profiles.map((p) => `<button class="ctl-item nav" data-profile="${p.id}"><b>${esc(p.name)}</b><small>${esc(p.description)}</small></button>`).join("")}</div>
        </section>
        <section class="live"><h3>Teste</h3>
          <div class="sticks"><span class="stick"><i id="ls"></i></span><span class="stick"><i id="rs"></i></span></div>
          <div class="trig"><span>LT</span><b><i id="lt"></i></b><span>RT</span><b><i id="rt"></i></b></div>
          <div class="chips">${["a", "b", "x", "y", "lb", "rb", "back", "start", "guide", "ls", "rs", "up", "down", "left", "right"]
            .map((b) => `<span class="chip" data-chip="${b}">${b.toUpperCase()}</span>`).join("")}</div>
        </section>
      </div>
      <p class="drivers" id="ctl-drivers"></p>
      <p class="dim">Durante um jogo, segure o botão ${S.pad === "playstation" ? "PS" : "Xbox"} (ou Back + Start) para voltar ao Hub.</p>
    </div>`;
    o.querySelectorAll<HTMLElement>("[data-profile]").forEach((b) => (b.onclick = () => void S.api.inputSetProfile(b.dataset.profile!).then(pollControls)));
    void pollControls();
  } else if (S.overlay === "steam") {
    o.innerHTML = S.qr ? steamQrView() : steamHomeView();
    const f = document.getElementById("steam-form");
    if (f) (f as HTMLFormElement).onsubmit = (e) => { e.preventDefault(); void saveSteam(); };
  } else if (S.overlay === "install") {
    const g = S.installFor!;
    const libs = [...S.libs].sort((x, y) => (y === S.installLib ? 1 : 0) - (x === S.installLib ? 1 : 0));
    o.innerHTML = `<form class="dialog narrow" role="dialog" aria-label="Instalar ${esc(g.title)}" id="install-form">
      <h2>Instalar ${esc(g.title)}</h2>
      <p class="desc">Em qual pasta da Steam instalar? O Hub baixa direto, sem abrir o seletor da Steam.</p>
      ${libs.map((l, i) => `<button type="button" class="btn nav${i === 0 ? " primary" : ""}" data-do="install-lib" data-lib="${esc(l)}">${esc(l)}</button>`).join("")}
      <button type="button" class="btn nav" data-do="osk-open">Senha da Steam: ${S.installPw ? "•".repeat(Math.min(S.installPw.length, 16)) : "não informada"}</button>
      <p class="desc">A senha só é necessária na primeira instalação e não é guardada. Depois, aprove o login no app Steam do celular, se ele pedir.</p>
      <div class="row-actions">
        <button type="button" class="btn nav" data-do="install-steam">Deixar a Steam perguntar</button>
        <button type="button" class="btn nav" data-do="close">Cancelar</button>
      </div></form>`;
  } else if (S.overlay === "osk") {
    const rows = ["1234567890", "qwertyuiop", "asdfghjkl-", "zxcvbnm._@", "!#$%&*+=?/"];
    const ch = (c: string) => (S.osk.shift ? c.toUpperCase() : c);
    o.innerHTML = `<div class="dialog osk" role="dialog" aria-label="Digitar senha">
      <h2>Senha da Steam</h2>
      <div class="osk-val">${S.osk.value ? "•".repeat(S.osk.value.length) : "&nbsp;"}</div>
      <div class="osk-grid">${rows.join("").split("").map((c) => `<button type="button" class="btn nav key" data-do="osk-key" data-k="${esc(ch(c))}">${esc(ch(c))}</button>`).join("")}</div>
      <div class="row-actions">
        <button type="button" class="btn nav" data-do="osk-shift">${S.osk.shift ? "abc" : "ABC"} <kbd>${gl.y}</kbd></button>
        <button type="button" class="btn nav" data-do="osk-key" data-k=" ">Espaço <kbd>${gl.x}</kbd></button>
        <button type="button" class="btn nav" data-do="osk-del">Apagar <kbd>${gl.b}</kbd></button>
        <button type="button" class="btn primary nav" data-do="osk-ok">OK <kbd>${gl.menu}</kbd></button>
        <button type="button" class="btn nav" data-do="osk-cancel">Cancelar</button>
      </div></div>`;
  } else if (S.overlay === "add") {
    o.innerHTML = `<form class="dialog narrow" role="dialog" aria-label="Adicionar atalho" id="add-form">
      <h2>Adicionar atalho</h2>
      <label>Nome<input class="nav" name="title" required autocomplete="off" placeholder="Ex.: Age of Empires II"></label>
      <label>Executável<span class="pick"><input class="nav" name="exe" required placeholder="${isWindows ? "C:\\Jogos\\...\\jogo.exe" : "/home/voce/Jogos/.../jogo"}"><button type="button" class="btn nav" data-do="browse">Procurar…</button></span></label>
      <label>Argumentos (opcional)<input class="nav" name="args" autocomplete="off" placeholder="-windowed"></label>
      <label>Capa vertical (URL ou arquivo, opcional)<input class="nav" name="portrait" autocomplete="off"></label>
      <div class="row-actions"><button type="submit" class="btn primary nav">Salvar</button><button type="button" class="btn nav" data-do="close">Cancelar</button></div>
    </form>`;
    $<HTMLFormElement>("#add-form").onsubmit = (e) => { e.preventDefault(); saveShortcut(); };
  }
  o.querySelectorAll<HTMLElement>("[data-do]").forEach((b) => (b.onclick = () => overlayDo(b.dataset.do!, b)));
  o.querySelectorAll<HTMLElement>("[data-theme]").forEach((b) => (b.onclick = () => pickTheme(Number(b.dataset.theme))));
  o.querySelectorAll<HTMLElement>("[data-accent]").forEach((b) => (b.onclick = () => pickAccent(Number(b.dataset.accent))));
  focusOverlayItem();
}

function steamHomeView(): string {
  const w = S.steamWeb;
  const acc = w?.accounts.find((a) => a.steamId === w.steamId);
  return `<form class="dialog narrow" role="dialog" aria-label="Biblioteca da Steam" id="steam-form">
      <h2>Biblioteca da Steam</h2>
      ${w?.loggedIn
        ? `<p class="desc">Conectado como <b>${esc(w.accountName || acc?.name || "sua conta")}</b>. O Hub guarda o login só neste PC.</p>
           <button type="button" class="btn nav" data-do="steam-logout">Sair da conta</button>`
        : `<p class="desc">Para mostrar também os jogos que você tem mas não instalou, entre com a sua conta Steam. Você aprova pelo app da Steam no celular, sem digitar senha aqui.</p>
           <button type="button" class="btn primary nav" data-do="qr-start">Entrar com QR code</button>`}
      <details class="alt"${w?.hasKey ? " open" : ""}>
        <summary class="nav" tabindex="0">Ou use uma chave da Steam Web API</summary>
        <ol class="steps">
          <li>Abra <b>steamcommunity.com/dev/apikey</b> e entre com a sua conta.</li>
          <li>Em "Domain name" escreva qualquer coisa (ex.: <i>localhost</i>) e confirme.</li>
          <li>Copie a chave e cole abaixo.</li>
        </ol>
        <button type="button" class="btn nav" data-do="open-apikey">Abrir a página da chave</button>
        <label><span>Chave da Steam Web API${w?.hasKey ? " (já salva; cole outra para trocar)" : ""}</span><input class="nav" name="key" autocomplete="off" spellcheck="false" placeholder="32 letras e números"></label>
        <label><span>Conta${acc ? `: <b>${esc(acc.name)}</b> (detectada neste PC)` : ""}</span><input class="nav" name="sid" autocomplete="off" placeholder="SteamID (opcional, 17 dígitos)" value="${esc(w?.steamId ?? "")}"></label>
        <div class="row-actions">
          <button type="submit" class="btn nav">Salvar chave</button>
          ${w?.hasKey ? `<button type="button" class="btn nav" data-do="steam-disconnect">Remover chave</button>` : ""}
        </div>
      </details>
      ${w?.message ? `<p class="bad">⚠ ${esc(w.message)}</p>` : ""}
      <div class="row-actions"><button type="button" class="btn nav" data-do="close">Fechar</button></div>
    </form>`;
}

function steamQrView(): string {
  const q = S.qr!;
  return `<div class="dialog narrow" role="dialog" aria-label="Entrar com QR code">
      <h2>Entrar com QR code</h2>
      <ol class="steps">
        <li>Abra o app <b>Steam</b> no celular.</li>
        <li>Use a leitura de QR code do app (ícone de QR code ou câmera).</li>
        <li>Aponte para o código abaixo e confirme o login.</li>
      </ol>
      <div class="qr-box" id="qr-box">${q.svg}</div>
      <p class="desc" id="qr-status">${q.scanned ? "Código lido. Confirme no celular." : "Aguardando você ler o código…"}</p>
      <div class="row-actions"><button type="button" class="btn nav" data-do="qr-cancel">Cancelar</button></div>
    </div>`;
}

let qrTimer = 0;
async function qrStart() {
  try {
    const r = await S.api.steamQrStart();
    S.qr = { svg: r.svg, scanned: false, interval: r.intervalMs };
    S.overlayFocus = 0;
    renderOverlay();
    qrTimer = window.setTimeout(qrPoll, S.qr.interval);
  } catch (e) {
    toast(String(e));
  }
}

async function qrPoll() {
  if (!S.qr || S.overlay !== "steam") return;
  try {
    const r = await S.api.steamQrPoll();
    if (!S.qr) return;
    if (r.state === "done") {
      S.qr = null;
      closeOverlay();
      toast("Conta conectada. Buscando sua biblioteca…");
      await refresh();
      const w = S.steamWeb;
      toast(w?.message ? `Steam: ${w.message}` : `${w?.owned ?? 0} jogos da sua conta Steam`);
      return;
    }
    S.qr.scanned = r.scanned;
    if (r.svg) { S.qr.svg = r.svg; const box = document.getElementById("qr-box"); if (box) box.innerHTML = r.svg; }
    const st = document.getElementById("qr-status");
    if (st) st.textContent = r.scanned ? "Código lido. Confirme no celular." : "Aguardando você ler o código…";
    qrTimer = window.setTimeout(qrPoll, S.qr.interval);
  } catch (e) {
    S.qr = null;
    renderOverlay();
    toast(String(e));
  }
}

function qrStop() {
  clearTimeout(qrTimer);
  if (S.qr) { S.qr = null; void S.api.steamQrCancel(); }
}

function miniLayout(t: Theme): string {
  const parts = t.layout.blocks.map((b) => {
    if (b === "hero") return `<i class="m-hero" style="background:${t.accents[0].c}"></i>`;
    if (b === "shelves") return `<i class="m-shelf ${t.layout.shelves.card}" style="--c:${t.tokens.panel}"></i>`;
    return `<i class="m-bar" style="background:${t.tokens.panel}"></i>`;
  });
  return parts.join("");
}

function describe(t: Theme): string {
  const bg = { none: "fundo fixo", drift: "fundo animado", particles: "partículas", "art-blur": "arte do jogo no fundo" }[t.animation.background];
  return `${t.layout.shelves.card === "portrait" ? "capas verticais" : "cartões largos"} · ${bg}`;
}

// Só o que está visível (itens dentro de um <details> fechado não recebem foco).
const overlayItems = () => Array.from(document.querySelectorAll<HTMLElement>("#overlay .nav")).filter((e) => e.offsetParent !== null);
function focusOverlayItem() {
  const items = overlayItems();
  if (!items.length) return;
  S.overlayFocus = Math.max(0, Math.min(items.length - 1, S.overlayFocus));
  items[S.overlayFocus].focus();
}

function openOverlay(o: Overlay) {
  S.overlay = o;
  S.overlayFocus = 0;
  renderOverlay();
}

function closeOverlay() {
  qrStop();
  S.overlay = null;
  renderOverlay();
  $("#app").focus();
}

/** Redesenha o teclado na tela mantendo o foco na mesma tecla. */
function oskRefresh() {
  const keep = S.overlayFocus;
  renderOverlay();
  S.overlayFocus = keep;
  focusOverlayItem();
}

/** Move o foco para a tecla mais próxima na direção pedida (grade do teclado). */
function oskMove(a: "up" | "down" | "left" | "right") {
  const items = overlayItems();
  const cur = items[S.overlayFocus];
  if (!cur) return;
  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  let best = -1, bestD = Infinity;
  items.forEach((el, i) => {
    if (i === S.overlayFocus) return;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
    const ok = a === "up" ? dy < -8 : a === "down" ? dy > 8 : a === "left" ? dx < -8 : dx > 8;
    if (!ok) return;
    const along = a === "up" || a === "down" ? Math.abs(dy) : Math.abs(dx);
    const across = a === "up" || a === "down" ? Math.abs(dx) : Math.abs(dy);
    const d = along + across * 3;
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best >= 0) { S.overlayFocus = best; focusOverlayItem(); }
}

async function overlayDo(what: string, el?: HTMLElement) {
  const g = focused();
  if (what === "close") closeOverlay();
  else if (what === "open-apikey") void S.api.openUrl("https://steamcommunity.com/dev/apikey").catch(() => toast("Abra steamcommunity.com/dev/apikey no navegador"));
  else if (what === "install-lib" || what === "install-steam") {
    const lib = what === "install-lib" ? el?.dataset.lib : undefined;
    const pw = S.installPw || undefined;
    S.installPw = "";
    const game = S.installFor;
    closeOverlay();
    if (game) await startInstall(game, lib, pw);
  }
  else if (what === "osk-open") { S.osk = { value: S.installPw, shift: false }; openOverlay("osk"); }
  else if (what === "osk-key") { S.osk.value += el?.dataset.k ?? ""; oskRefresh(); }
  else if (what === "osk-del") { S.osk.value = S.osk.value.slice(0, -1); oskRefresh(); }
  else if (what === "osk-shift") { S.osk.shift = !S.osk.shift; oskRefresh(); }
  else if (what === "osk-ok") { S.installPw = S.osk.value; openOverlay("install"); }
  else if (what === "osk-cancel") openOverlay("install");
  else if (what === "qr-start") await qrStart();
  else if (what === "qr-cancel") { qrStop(); renderOverlay(); }
  else if (what === "steam-logout") {
    await S.api.steamLogout();
    closeOverlay();
    toast("Você saiu da conta Steam");
    await refresh();
  }
  else if (what === "steam-disconnect") {
    await S.api.steamWebConfigure(null, null);
    closeOverlay();
    toast("Chave removida");
    await refresh();
  }
  else if (what === "cycle-profile" && g) {
    const ids = S.profiles.map((p) => p.id);
    const cur = ids.indexOf(S.gameProfiles[g.id] ?? "off");
    const next = ids[(cur + 1) % ids.length];
    if (next === "off") delete S.gameProfiles[g.id];
    else S.gameProfiles[g.id] = next;
    saveSettings();
    const keep = S.overlayFocus;
    renderOverlay();
    S.overlayFocus = keep;
    focusOverlayItem();
  }
  else if (what === "play" && g) { closeOverlay(); play(g); }
  else if (what === "remove" && g) {
    const id = shortcutLocalId(g);
    if (id) await S.api.removeShortcut(id);
    closeOverlay();
    toast(`${g.title} removido`);
    await refresh();
  } else if (what === "browse") {
    const path = await S.api.pickExe();
    if (path) {
      const f = $<HTMLFormElement>("#add-form");
      (f.elements.namedItem("exe") as HTMLInputElement).value = path;
      const title = f.elements.namedItem("title") as HTMLInputElement;
      if (!title.value) title.value = path.split(/[\\/]/).pop()!.replace(/\.(exe|bat|lnk|url)$/i, "");
    }
  }
}

async function saveSteam() {
  const f = $<HTMLFormElement>("#steam-form");
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  const key = v("key") || null;
  if (!key && !S.steamWeb?.hasKey) { toast("Cole a chave da Steam Web API"); return; }
  try {
    // sem chave nova, mantém a atual: o núcleo só troca o SteamID
    await S.api.steamWebConfigure(key ?? "__keep__", v("sid") || null);
  } catch (e) {
    toast(String(e));
    return;
  }
  closeOverlay();
  toast("Buscando sua biblioteca na Steam…");
  await refresh();
  const w = S.steamWeb;
  toast(w?.message ? `Steam: ${w.message}` : `${w?.owned ?? 0} jogos da sua conta Steam`);
}

async function saveShortcut() {
  const f = $<HTMLFormElement>("#add-form");
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  if (!v("title") || !v("exe")) { toast("Preencha nome e executável"); return; }
  try {
    await S.api.addShortcut({
      title: v("title"),
      exe: v("exe"),
      args: v("args") ? v("args").match(/"[^"]*"|\S+/g)!.map((a) => a.replace(/^"|"$/g, "")) : [],
      art: v("portrait") ? { portrait: v("portrait") } : {},
    });
    closeOverlay();
    toast(`${v("title")} adicionado`);
    await refresh();
  } catch (e) {
    toast(`Não foi possível salvar: ${e}`);
  }
}

// ---------- controles ----------

let ctlTimer = 0;
let lastPads = "";
async function pollControls() {
  clearTimeout(ctlTimer);
  if (S.overlay !== "controls") return;
  let st: InputStatus;
  try { st = await S.api.inputStatus(); } catch { return; }
  if (S.overlay !== "controls") return;
  const padsKey = st.pads.map((p) => `${p.id}:${p.selected}`).join(",");
  const list = document.getElementById("ctl-pads");
  if (list && padsKey !== lastPads) {
    lastPads = padsKey;
    const focusedIdx = S.overlayFocus;
    list.innerHTML = st.pads.length
      ? st.pads.map((p) => `<button class="ctl-item nav${p.selected ? " on" : ""}" data-pad="${p.id}"><b>${esc(p.name)}</b><small>${{ xbox: "Xbox", playstation: "PlayStation", nintendo: "Nintendo", generic: "Genérico" }[p.family]}${p.selected ? " · em uso" : ""}</small></button>`).join("")
      : `<p class="dim">Nenhum controle encontrado. Conecte por USB ou Bluetooth.</p>`;
    list.querySelectorAll<HTMLElement>("[data-pad]").forEach((b) => (b.onclick = () => void S.api.inputSelectPad(Number(b.dataset.pad))));
    S.overlayFocus = focusedIdx;
    focusOverlayItem();
  }
  document.querySelectorAll<HTMLElement>("[data-profile]").forEach((b) => b.classList.toggle("on", b.dataset.profile === st.profile));
  document.querySelectorAll<HTMLElement>("[data-chip]").forEach((c) => c.classList.toggle("on", st.pressed.includes(c.dataset.chip!)));
  const dot = (id: string, x: number, y: number) => { const e = document.getElementById(id); if (e) e.style.transform = `translate(${x * 34}px, ${y * 34}px)`; };
  dot("ls", st.state.lx, st.state.ly);
  dot("rs", st.state.rx, st.state.ry);
  const bar = (id: string, v: number) => { const e = document.getElementById(id); if (e) e.style.width = `${Math.round(v * 100)}%`; };
  bar("lt", st.state.lt);
  bar("rt", st.state.rt);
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
  ctlTimer = window.setTimeout(pollControls, 80);
}

// ---------- ações ----------

async function play(g: Game) {
  if (g.id === ADD_ID) { openOverlay("add"); return; }
  if (g.id === STEAM_ID) { openOverlay("steam"); return; }
  if (!g.installed) {
    if (S.installs[g.id]) { toast(installText(g.id)); return; }
    const libs = steamConnected() && g.connector === "steam" ? await S.api.steamLibraries().catch(() => []) : [];
    if (libs.length) {
      S.libs = libs; S.installFor = g;
      if (!libs.includes(S.installLib)) S.installLib = libs[0];
      openOverlay("install");
      return;
    }
    await startInstall(g);
    return;
  }
  const prof = S.gameProfiles[g.id] ?? "off";
  toast(prof === "off" ? `Abrindo ${g.title}…` : `Abrindo ${g.title} · ${profileName(prof)}`);
  try {
    await S.api.inputSetProfile(prof);
    await S.api.launch(g.id);
  } catch (e) {
    toast(`Não foi possível abrir: ${e}`);
  }
}

async function startInstall(g: Game, library?: string, password?: string) {
  toast(library ? `Instalando ${g.title} em ${library}…` : `Pedindo a instalação de ${g.title} à Steam…`);
  try {
    await S.api.install(g.id, library, password);
    if (library) { S.installLib = library; saveSettings(); }
    S.installs[g.id] = { pct: null, since: Date.now(), msg: "" };
    render();
    void pollInstalls();
  } catch (e) { toast(`Não foi possível instalar: ${e}`); }
}

function installText(id: string): string {
  const p = S.installs[id]?.pct;
  const m = S.installs[id]?.msg;
  return p == null ? (m || "Aguardando a Steam iniciar o download…") : `Baixando… ${p}%`;
}

let installTimer = 0;
async function pollInstalls() {
  window.clearTimeout(installTimer);
  const ids = Object.keys(S.installs);
  if (!ids.length) return;
  let finished = false;
  for (const id of ids) {
    const p = await S.api.installProgress(id).catch(() => null);
    const title = S.games.find((g) => g.id === id)?.title ?? "Jogo";
    if (p?.error) {
      delete S.installs[id]; finished = true;
      toast(`${title}: ${p.error}`);
    } else if (p?.installed) {
      delete S.installs[id]; finished = true;
      toast(`${title} instalado!`);
    } else if (p?.started || p?.message) {
      S.installs[id].msg = p.message ?? "";
      if (p.started) S.installs[id].pct = p.bytes_total ? Math.min(99, Math.floor((p.bytes_done / p.bytes_total) * 100)) : 0;
      const bar = document.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(id)}"] .prog i`);
      if (bar) bar.style.width = `${S.installs[id].pct}%`;
    } else if (Date.now() - S.installs[id].since > 300_000) {
      delete S.installs[id]; finished = true;
      toast(`A Steam não começou a instalar ${title}. Confirme a janela dela, se ela abriu.`);
    }
  }
  if (finished) await refresh(); else update();
  installTimer = window.setTimeout(pollInstalls, 2000);
}

function pickTheme(i: number) {
  S.themeIdx = (i + THEMES.length) % THEMES.length;
  S.accentIdx = 0;
  S.tab = 0; S.row = 0; S.col = 0;
  applyTheme();
}

function pickAccent(i: number) {
  const n = theme().accents.length;
  S.accentIdx = (i + n) % n;
  applyTheme();
}

function applyTheme() {
  const t = theme();
  applyTokens(t, t.accents[S.accentIdx] ?? t.accents[0]);
  setBackground(t);
  buildRows();
  render();
  saveSettings();
}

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

function onAction(a: Action) {
  if (S.overlay === "theme") {
    if (a === "left" || a === "right") pickTheme(S.themeIdx + (a === "right" ? 1 : -1));
    else if (a === "up" || a === "down") pickAccent(S.accentIdx + (a === "down" ? 1 : -1));
    else if (a === "a" || a === "b" || a === "menu") closeOverlay();
    return;
  }
  if (S.overlay === "osk") {
    if (a === "up" || a === "down" || a === "left" || a === "right") oskMove(a);
    else if (a === "a") overlayItems()[S.overlayFocus]?.click();
    else if (a === "b") void overlayDo("osk-del");
    else if (a === "y") void overlayDo("osk-shift");
    else if (a === "x") void overlayDo("osk-key", Object.assign(document.createElement("i"), { dataset: { k: " " } }) as HTMLElement);
    else if (a === "menu") void overlayDo("osk-ok");
    return;
  }
  if (S.overlay) {
    if (a === "b") closeOverlay();
    else if (a === "up" || a === "left") { S.overlayFocus--; focusOverlayItem(); }
    else if (a === "down" || a === "right") { S.overlayFocus++; focusOverlayItem(); }
    else if (a === "a") {
      const el = overlayItems()[S.overlayFocus];
      if (el && (el.tagName === "BUTTON" || el.tagName === "SUMMARY")) el.click();
    }
    return;
  }
  const row = S.rows[S.row];
  const g = focused();
  switch (a) {
    case "left": S.col = Math.max(0, S.col - 1); break;
    case "right": S.col = Math.min((row?.items.length ?? 1) - 1, S.col + 1); break;
    case "up": case "down": {
      const r = Math.max(0, Math.min(S.rows.length - 1, S.row + (a === "up" ? -1 : 1)));
      if (r !== S.row) { S.row = r; S.col = Math.min(S.col, S.rows[r].items.length - 1); }
      break;
    }
    case "lb": case "rb": {
      const n = theme().tabs.length;
      if (n < 2) return;
      S.tab = (S.tab + (a === "rb" ? 1 : n - 1)) % n;
      S.row = 0; S.col = 0;
      buildRows();
      render();
      return;
    }
    case "a": if (g) play(g); return;
    case "y": if (g && !isPseudo(g)) openOverlay("details"); return;
    case "menu": openOverlay("theme"); return;
    case "x": openOverlay("controls"); return;
    case "view": void refresh(); toast("Biblioteca atualizada"); return;
    default: return;
  }
  update();
}

function bindPointer() {
  document.querySelectorAll<HTMLElement>(".card").forEach((c) => {
    c.onclick = () => {
      const r = Number(c.dataset.r), col = Number(c.dataset.c);
      if (r === S.row && col === S.col) onAction("a");
      else { S.row = r; S.col = col; update(); }
    };
  });
  document.querySelectorAll<HTMLElement>("[data-tab]").forEach((t) => {
    t.onclick = () => { S.tab = Number(t.dataset.tab); S.row = 0; S.col = 0; buildRows(); render(); };
  });
  document.querySelectorAll<HTMLElement>("[data-open]").forEach((t) => (t.onclick = () => openOverlay("theme")));
  const hero = document.getElementById("hero");
  if (hero) hero.onclick = (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act) onAction(act as Action);
  };
}

let toastTimer = 0;
export function toast(msg: string) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("on"), 2600);
}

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
  const ti = THEMES.findIndex((t) => t.id === saved.theme);
  if (ti >= 0) S.themeIdx = ti;
  if (typeof saved.accent === "number") S.accentIdx = Math.min(saved.accent, theme().accents.length - 1);
  if (typeof saved.installLib === "string") S.installLib = saved.installLib;
  if (saved.gameProfiles && typeof saved.gameProfiles === "object") S.gameProfiles = saved.gameProfiles as Record<string, string>;
  S.profiles = await S.api.inputProfiles().catch(() => []);
  S.api.onReturnToHub(() => { closeOverlay(); toast("De volta ao Hub"); void refresh(); });
  const t = theme();
  applyTokens(t, t.accents[S.accentIdx]);
  setBackground(t);
  render();
  startInput({
    onAction,
    onPadChange: (kind) => { S.pad = kind; if (!S.overlay) render(); },
  });
  setInterval(tickClock, 10_000);
  // Ao voltar de um jogo, relê a biblioteca (último acesso, novos instalados).
  let last = 0;
  window.addEventListener("focus", () => { if (Date.now() - last > 5000) { last = Date.now(); void refresh(); } });
  addEventListener("resize", () => update());
  await refresh();
  tickClock();
}
