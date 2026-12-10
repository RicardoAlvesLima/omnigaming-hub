// SPDX-License-Identifier: GPL-3.0-or-later
//
// Desenho do controle por modelo (DualSense e Xbox). O mesmo SVG serve para a
// tela de Controles e para o teste: `updatePad` acende os botões apertados,
// move os analógicos e enche os arcos dos gatilhos conforme a pressão.

export type PadFamily = "playstation" | "xbox";

interface Geo {
  body: string; core: string; tp: string;
  dpad: [number, number]; face: [number, number]; fs: number;
  ls: [number, number]; rs: [number, number];
  guide: [number, number]; view: [number, number]; menu: [number, number];
  pill: boolean; sym: boolean;
}

const GEO: Record<PadFamily, Geo> = {
  playstation: {
    body: "M118 58 C160 50 210 48 260 48 C310 48 360 50 402 58 C446 66 470 88 484 124 C500 166 512 216 514 254 C516 290 498 308 472 306 C450 304 436 290 420 266 C404 242 390 226 364 222 C330 218 300 226 260 226 C220 226 190 218 156 222 C130 226 116 242 100 266 C84 290 70 304 48 306 C22 308 4 290 6 254 C8 216 20 166 36 124 C50 88 74 66 118 58 Z",
    core: "M174 150 L346 150 C362 150 370 160 372 176 L376 222 C338 218 300 226 260 226 C220 226 182 218 144 222 L148 176 C150 160 158 150 174 150 Z",
    tp: "M184 54 L336 54 L336 128 Q336 146 318 146 L202 146 Q184 146 184 128 Z",
    dpad: [108, 128], face: [412, 128], fs: 31, ls: [190, 186], rs: [330, 186],
    guide: [260, 190], view: [168, 74], menu: [352, 74], pill: true, sym: true,
  },
  xbox: {
    body: "M142 58 C200 48 320 48 378 58 C428 66 458 82 474 114 C492 152 504 200 510 244 C516 284 496 306 468 304 C444 302 430 286 414 262 C400 242 388 230 362 228 C320 224 300 226 260 226 C220 226 200 224 158 228 C132 230 120 242 106 262 C90 286 76 302 52 304 C24 306 4 284 10 244 C16 200 28 152 46 114 C62 82 92 66 142 58 Z",
    core: "", tp: "",
    dpad: [196, 182], face: [394, 122], fs: 29, ls: [130, 122], rs: [324, 182],
    guide: [260, 84], view: [222, 124], menu: [298, 124], pill: false, sym: false,
  },
};

const XB_COL: Record<string, string> = { a: "#6CD46C", b: "#FF6B6B", x: "#5AB0FF", y: "#F2D04B" };

function face(g: Geo): string {
  const [cx, cy] = g.face, s = g.fs;
  const pos: Record<string, [number, number]> = { y: [cx, cy - s], b: [cx + s, cy], a: [cx, cy + s], x: [cx - s, cy] };
  let o = `<circle class="pd-well" cx="${cx}" cy="${cy}" r="${s + 22}"/>`;
  for (const k of ["y", "b", "a", "x"]) {
    const [x, y] = pos[k];
    o += `<circle class="pd-btn" data-b="${k}" cx="${x}" cy="${y}" r="15"/>`;
    if (g.sym) {
      if (k === "y") o += `<path class="pd-sym" d="M${x} ${y - 7}l7.5 12h-15z"/>`;
      if (k === "b") o += `<circle class="pd-sym" cx="${x}" cy="${y}" r="6.5"/>`;
      if (k === "a") o += `<path class="pd-sym" d="M${x - 6} ${y - 6}l12 12M${x + 6} ${y - 6}l-12 12"/>`;
      if (k === "x") o += `<rect class="pd-sym" x="${x - 6}" y="${y - 6}" width="12" height="12" rx="1"/>`;
    } else o += `<text class="pd-lbl" x="${x}" y="${y}" style="fill:${XB_COL[k]}">${k.toUpperCase()}</text>`;
  }
  return o;
}

function dpad(g: Geo): string {
  const [cx, cy] = g.dpad, a = 11, l = 30;
  let o = `<circle class="pd-well" cx="${cx}" cy="${cy}" r="${l + 12}"/>`;
  if (g.sym) {
    o += `<path class="pd-btn" data-b="up" d="M${cx - 10} ${cy - l}h20v18l-10 9-10-9z"/><path class="pd-btn" data-b="down" d="M${cx - 10} ${cy + l}h20v-18l-10-9-10 9z"/>`;
    o += `<path class="pd-btn" data-b="left" d="M${cx - l} ${cy - 10}v20h18l9-10-9-10z"/><path class="pd-btn" data-b="right" d="M${cx + l} ${cy - 10}v20h-18l-9-10 9-10z"/>`;
  } else {
    o += `<path class="pd-btn" data-b="up" d="M${cx - a} ${cy - a}v-${l - a - 2}q0-4 4-4h${2 * a - 8}q4 0 4 4v${l - a - 2}z"/><path class="pd-btn" data-b="down" d="M${cx - a} ${cy + a}v${l - a - 2}q0 4 4 4h${2 * a - 8}q4 0 4-4v-${l - a - 2}z"/>`;
    o += `<path class="pd-btn" data-b="left" d="M${cx - a} ${cy - a}h-${l - a - 2}q-4 0-4 4v${2 * a - 8}q0 4 4 4h${l - a - 2}z"/><path class="pd-btn" data-b="right" d="M${cx + a} ${cy - a}h${l - a - 2}q4 0 4 4v${2 * a - 8}q0 4-4 4h-${l - a - 2}z"/>`;
  }
  return o;
}

const stick = (k: string, [x, y]: [number, number]) =>
  `<circle class="pd-well" cx="${x}" cy="${y}" r="32"/><g data-knob="${k}"><circle class="pd-btn pd-knob" data-b="${k}" cx="${x}" cy="${y}" r="22"/><circle class="pd-sym" cx="${x}" cy="${y}" r="14" style="opacity:.5"/></g>`;

/** L1/R1 e L2/R2 em arcos que seguem a curva do ombro, por trás do corpo. */
const shoulder = (side: "l" | "r") =>
  `<path class="pd-arc pd-l2" d="M40 112 C48 76 84 46 132 34"/><path class="pd-arcf pd-l2" data-arc="${side}" d="M40 112 C48 76 84 46 132 34" pathLength="100" stroke-dasharray="0 100"/>` +
  `<path class="pd-arc" data-b="${side === "l" ? "lb" : "rb"}" d="M50 122 C58 86 92 58 140 50"/>`;

export function padSvg(family: PadFamily, cls = ""): string {
  const g = GEO[family];
  let o = `<svg viewBox="0 0 520 320" class="pad ${cls}" aria-hidden="true"><g>${shoulder("l")}</g><g transform="matrix(-1 0 0 1 520 0)">${shoulder("r")}</g>`;
  o += `<path class="pd-body" d="${g.body}"/>`;
  if (g.core) o += `<path class="pd-core" d="${g.core}"/>`;
  if (g.tp) o += `<path class="pd-btn pd-tp" data-b="pad" d="${g.tp}"/>`;
  o += dpad(g) + face(g) + stick("ls", g.ls) + stick("rs", g.rs);
  const [gx, gy] = g.guide;
  o += `<circle class="pd-btn" data-b="guide" cx="${gx}" cy="${gy}" r="${family === "xbox" ? 15 : 9}"/>`;
  if (family === "xbox") o += `<circle class="pd-sym" cx="${gx}" cy="${gy}" r="7.5"/><path class="pd-sym" d="M${gx - 5} ${gy - 5}Q${gx} ${gy} ${gx + 5} ${gy + 5}M${gx + 5} ${gy - 5}Q${gx} ${gy} ${gx - 5} ${gy + 5}" style="stroke-width:1.6"/>`;
  else o += `<rect class="pd-btn" x="${gx - 9}" y="${gy + 16}" width="18" height="5" rx="2.5"/>`;
  const [vx, vy] = g.view, [mx, my] = g.menu;
  if (g.pill) o += `<rect class="pd-btn" data-b="view" x="${vx - 4}" y="${vy - 10}" width="8" height="20" rx="4"/><rect class="pd-btn" data-b="menu" x="${mx - 4}" y="${my - 10}" width="8" height="20" rx="4"/>`;
  else o += `<circle class="pd-btn" data-b="view" cx="${vx}" cy="${vy}" r="8"/><circle class="pd-btn" data-b="menu" cx="${mx}" cy="${my}" r="8"/><rect class="pd-btn" x="253" y="${vy - 4}" width="14" height="9" rx="4.5"/>`;
  return o + "</svg>";
}

export interface PadState {
  /** Nomes como o serviço de entrada informa: a, b, back, start, lb, up… */
  pressed: string[];
  lx: number; ly: number; rx: number; ry: number; lt: number; rt: number;
}

const ALIAS: Record<string, string> = { back: "view", start: "menu" };

/** Aplica o estado atual ao desenho que está dentro de `root`. */
export function updatePad(root: ParentNode, st: PadState): void {
  const on = new Set(st.pressed.map((p) => ALIAS[p] ?? p));
  // Gatilhos digitais (sem pressão) contam como 100%.
  const lt = on.has("lt") ? 1 : st.lt, rt = on.has("rt") ? 1 : st.rt;
  root.querySelectorAll<SVGElement>("[data-b]").forEach((e) => e.classList.toggle("on", on.has(e.dataset.b!)));
  const knob = (k: string, x: number, y: number) => root.querySelectorAll<SVGElement>(`[data-knob="${k}"]`).forEach((e) => { e.style.transform = `translate(${x * 9}px, ${y * 9}px)`; });
  knob("ls", st.lx, st.ly);
  knob("rs", st.rx, st.ry);
  for (const [side, v] of [["l", lt], ["r", rt]] as const) {
    const p = Math.max(0, Math.min(1, v));
    root.querySelectorAll<SVGElement>(`[data-arc="${side}"]`).forEach((e) => { e.setAttribute("stroke-dasharray", `${p * 100} 100`); e.style.opacity = p < 0.01 ? "0" : "1"; });
  }
}
