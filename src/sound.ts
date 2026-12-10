// SPDX-License-Identifier: GPL-3.0-or-later
//
// Sons de navegação, sintetizados com Web Audio (sem arquivos de áudio).
// Cada estilo é um instrumento (soma de parciais) tocando a mesma melodia curta
// para cada evento. Os parâmetros do usuário mudam tom, duração, brilho e volume.

export type SoundEv = "move" | "tab" | "select" | "back" | "blocked" | "open" | "close" | "on" | "off" | "connect" | "done" | "toast";

export interface SoundCfg {
  pack: string;
  on: boolean;
  vol: number;
  semi: number;
  tail: number;
  bright: number;
  rise: number;
  gN: number;
  gA: number;
  gW: number;
  preview: boolean;
}

export const DEFAULT_SOUND: SoundCfg = { pack: "taca", on: true, vol: 60, semi: 0, tail: 100, bright: 80, rise: 50, gN: 100, gA: 100, gW: 100, preview: true };
export const SND: SoundCfg = { ...DEFAULT_SOUND };

export interface ParamDef { key: keyof SoundCfg & string; label: string; min: number; max: number; step: number; hint: string; fmt: (v: number) => string }
export const PARAMS: ParamDef[] = [
  { key: "vol", label: "Volume geral", min: 0, max: 100, step: 5, hint: "Quanto os sons aparecem", fmt: (v) => `${v}%` },
  { key: "semi", label: "Tom", min: -6, max: 6, step: 1, hint: "Mais grave ou mais agudo", fmt: (v) => `${v > 0 ? "+" : ""}${v} semitons` },
  { key: "tail", label: "Duração", min: 50, max: 200, step: 10, hint: "Quanto o som demora a sumir", fmt: (v) => `${v}%` },
  { key: "bright", label: "Brilho", min: 0, max: 100, step: 5, hint: "Suaviza os agudos", fmt: (v) => `${v}%` },
  { key: "rise", label: "Subida ao andar", min: 0, max: 100, step: 10, hint: "O som sobe de tom a cada passo", fmt: (v) => (v === 0 ? "Desligada" : `${v}%`) },
  { key: "gN", label: "Navegação", min: 0, max: 100, step: 10, hint: "Passo e virada", fmt: (v) => `${v}%` },
  { key: "gA", label: "Ações", min: 0, max: 100, step: 10, hint: "Confirmar, recuar, abrir, ligar", fmt: (v) => `${v}%` },
  { key: "gW", label: "Avisos", min: 0, max: 100, step: 10, hint: "Limite, conexão, pronto, aviso", fmt: (v) => `${v}%` },
];
export const paramDef = (k: string) => PARAMS.find((p) => p.key === k);

export interface PackInfo { n: string; i: string; d: string; inst: string; c: [string, string] }
export const PACKS: Record<string, PackInfo> = {
  taca: { n: "Taça", i: "Vidro cristalino", d: "Taça de cristal: brilhante, com cauda longa. A base escolhida.", inst: "vidro", c: ["#7c5cff", "#33c8ff"] },
  catedral: { n: "Catedral", i: "Sino tubular", d: "Sino grave e solene, com parciais metálicos.", inst: "tubular", c: ["#b8860b", "#ffd76a"] },
  caixinha: { n: "Caixinha", i: "Celesta", d: "Caixinha de música: delicada, curta e brilhante.", inst: "celesta", c: ["#ff7eb6", "#ffb86b"] },
  savana: { n: "Savana", i: "Kalimba", d: "Lâmina de metal com um \"tok\" de polegar. Aconchegante.", inst: "kalimba", c: ["#e0592a", "#f5a623"] },
  penumbra: { n: "Penumbra", i: "Vibrafone", d: "Lâmina longa com vibrato lento. Jazz de fim de noite.", inst: "vibrafone", c: ["#2b3a8f", "#7a5cff"] },
  nevoa: { n: "Névoa", i: "Armônica de vidro", d: "Ataque suave, quase sem clique. Etéreo e discreto.", inst: "armonica", c: ["#4a6a8a", "#b8d4e8"] },
  salao: { n: "Salão", i: "Pizzicato de cordas", d: "Cordas beliscadas, curtas e secas. Elegante e leve.", inst: "pizzicato", c: ["#8a2b4a", "#e06a7a"] },
  aurora: { n: "Aurora", i: "Harpa", d: "Dedilhado quente com um leve toque de unha.", inst: "harpa", c: ["#d9617a", "#ffc07a"] },
  praia: { n: "Praia", i: "Steel drum", d: "Tambor de aço caribenho: alegre e solar.", inst: "steeldrum", c: ["#0aa5a5", "#7be0a0"] },
  templo: { n: "Templo", i: "Gamelão", d: "Metalofone balinês: misterioso e exótico.", inst: "gamelao", c: ["#5b2a86", "#c24dff"] },
  brinquedo: { n: "Brinquedo", i: "Piano de brinquedo", d: "Barrinhas metálicas pequenas, brilhantes e divertidas.", inst: "piano_brinquedo", c: ["#e8412c", "#ffd23f"] },
  brisa: { n: "Brisa", i: "Sino de vento", d: "Tubinhos soltos com cauda longa. Calmo, quase ambiente.", inst: "sino_vento", c: ["#2f7d6d", "#9be3c9"] },
};
export const PACK_ORDER = Object.keys(PACKS);

export const SOUND_LIST: [SoundEv, string, string][] = [
  ["move", "Passo", "mover o foco"], ["tab", "Virada", "trocar de aba"], ["select", "Confirmar", "botão A"], ["back", "Recuar", "botão B"],
  ["blocked", "Limite", "fim da lista"], ["open", "Abrir", "painel ou menu"], ["close", "Fechar", "painel ou menu"], ["on", "Ligar", "interruptor"],
  ["off", "Desligar", "interruptor"], ["connect", "Conexão", "controle conectado"], ["done", "Pronto", "instalação concluída"], ["toast", "Aviso", "mensagem rápida"],
];

type Note = [freq: number, at: number, gain: number, dur: number];
const SCORE: Record<SoundEv, Note[]> = {
  move: [[2093, 0, .1, .12]], tab: [[1568, 0, .14, .16]],
  select: [[1175, 0, .22, .3], [1568, .07, .18, .4]], back: [[1175, 0, .2, .24], [880, .06, .14, .24]],
  blocked: [[415, 0, .2, .12], [392, .1, .2, .14]],
  open: [[1047, 0, .16, .4], [1568, .07, .14, .4], [2093, .14, .12, .5]], close: [[2093, 0, .12, .3], [1568, .07, .14, .3], [1047, .14, .16, .4]],
  on: [[1319, 0, .18, .18], [1976, .07, .18, .3]], off: [[1319, 0, .16, .16], [988, .07, .16, .26]],
  connect: [[988, 0, .16, .3], [1319, .1, .16, .3], [1760, .2, .18, .5]],
  done: [[1047, 0, .16, .3], [1319, .09, .16, .3], [1568, .18, .16, .3], [2093, .27, .2, .7]],
  toast: [[1760, 0, .14, .3], [2349, .04, .08, .3]],
};
const GROUP: Record<SoundEv, "gN" | "gA" | "gW"> = {
  move: "gN", tab: "gN", select: "gA", back: "gA", open: "gA", close: "gA", on: "gA", off: "gA", blocked: "gW", connect: "gW", done: "gW", toast: "gW",
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let lp: BiquadFilterNode | null = null;

const cutoff = () => 800 * Math.pow(16000 / 800, SND.bright / 100);
export function applyMaster(): void {
  if (!ctx || !master || !lp) return;
  master.gain.value = SND.on ? Math.pow(SND.vol / 100, 1.6) * 0.9 : 0;
  lp.frequency.value = cutoff();
}
/** Cria o contexto de áudio e o acorda. O navegador só libera som depois de uma ação do usuário. */
export function resumeAudio(): void {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 0.5;
    master.connect(lp);
    lp.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  applyMaster();
}

function noise(f: number, q: number, dur: number, gain: number, at: number): void {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + at;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource();
  s.buffer = buf;
  const fl = ctx.createBiquadFilter();
  fl.type = "bandpass";
  fl.frequency.value = f;
  fl.Q.value = q;
  const e = ctx.createGain();
  e.gain.value = gain;
  s.connect(fl); fl.connect(e); e.connect(master);
  s.start(t0);
}

type Part = [ratio: number, gain: number, decay: number];
function partials(f: number, at: number, g: number, d: number, list: Part[], o: { a?: number; trem?: number } = {}): void {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + at;
  const sub = ctx.createGain();
  sub.gain.value = o.trem ? 0.7 : 1;
  sub.connect(master);
  if (o.trem) {
    const l = ctx.createOscillator();
    const lg = ctx.createGain();
    l.frequency.value = o.trem;
    lg.gain.value = 0.3;
    l.connect(lg); lg.connect(sub.gain);
    l.start(t0); l.stop(t0 + d * 1.6 + 0.1);
  }
  for (const [r, gm, dm] of list) {
    if (f * r > 14000) continue;
    const os = ctx.createOscillator();
    const e = ctx.createGain();
    const a = o.a ?? 0.002, dd = d * dm;
    os.frequency.value = f * r;
    os.connect(e); e.connect(sub);
    e.gain.setValueAtTime(0.0001, t0);
    e.gain.exponentialRampToValueAtTime(Math.max(0.0002, g * gm), t0 + a);
    e.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dd);
    os.start(t0); os.stop(t0 + a + dd + 0.05);
  }
}

type Inst = (f: number, t: number, g: number, d: number) => void;
const INST: Record<string, Inst> = {
  vidro: (f, t, g, d) => partials(f, t, g, d, [[1, 1, 1.3], [1.5, .4, .9], [2, .3, .7]], { a: .001 }),
  tubular: (f, t, g, d) => partials(f * .5, t, g * .8, d * 3, [[1, 1, 1], [2.76, .5, .6], [5.4, .3, .4], [8.93, .15, .25]], { a: .001 }),
  celesta: (f, t, g, d) => partials(f, t, g * 1.2, d * .9, [[1, 1, .8], [4, .35, .25], [6.3, .12, .15]], { a: .001 }),
  kalimba: (f, t, g, d) => { partials(f * .5, t, g * 1.5, d * .9, [[1, 1, .7], [5.4, .25, .12], [9.2, .08, .06]], { a: .001 }); noise(2600, 1.5, .015, g * 1.4, t); },
  vibrafone: (f, t, g, d) => partials(f, t, g * 1.1, d * 1.6, [[1, 1, 1], [4, .3, .3], [10, .08, .1]], { a: .002, trem: 5.5 }),
  armonica: (f, t, g, d) => partials(f, t, g * .9, d * 1.4, [[1, 1, 1.2], [2, .25, 1], [3, .08, .8]], { a: .03 }),
  pizzicato: (f, t, g, d) => partials(f * .5, t, g * 1.2, d * .7, [[1, 1, .5], [2, .55, .3], [3, .35, .2], [4, .2, .12]], { a: .001 }),
  harpa: (f, t, g, d) => { partials(f * .5, t, g, d * 1.5, [[1, 1, 1], [2, .45, .6], [3, .25, .4], [4, .12, .25]], { a: .001 }); noise(1800, .8, .012, g * .8, t); },
  steeldrum: (f, t, g, d) => partials(f * .5, t, g * 1.2, d * 1.1, [[1, 1, .9], [2, .8, .7], [3, .4, .4], [4.2, .15, .2]], { a: .002 }),
  gamelao: (f, t, g, d) => partials(f * .5, t, g * .9, d * 1.8, [[1, 1, 1.2], [1.59, .4, .8], [2.14, .3, .6], [2.3, .2, .4]], { a: .001 }),
  piano_brinquedo: (f, t, g, d) => partials(f * .75, t, g * 1.4, d * .6, [[1, 1, .6], [2.9, .4, .3], [4.8, .2, .2], [7.1, .1, .12]], { a: .001 }),
  sino_vento: (f, t, g, d) => partials(f, t, g * .8, d * 2, [[1, 1, 2], [2.4, .5, 1.6], [3.9, .3, 1.2]], { a: .001 }),
};

/** Toca um evento. `pack` toca outro estilo sem trocar o escolhido (prévia); `pitch` é um multiplicador. */
export function play(ev: SoundEv, o: { pack?: string; pitch?: number } = {}): void {
  if (!SND.on) return;
  resumeAudio();
  if (!ctx || ctx.state !== "running") return;
  const inst = INST[(PACKS[o.pack ?? SND.pack] ?? PACKS.taca).inst];
  const gv = SND[GROUP[ev]] / 100;
  const sh = Math.pow(2, SND.semi / 12) * (o.pitch ?? 1);
  const tl = SND.tail / 100;
  for (const [f, t, g, d] of SCORE[ev]) inst(ev === "blocked" ? f * sh * 0.8 : f * sh, t, g * gv, d * tl);
}

/** Restaura as configurações salvas, ignorando o que não faz sentido. */
export function loadSound(saved: unknown): void {
  Object.assign(SND, DEFAULT_SOUND);
  const s = saved as Partial<Record<keyof SoundCfg, unknown>> | null;
  if (!s || typeof s !== "object") return;
  if (typeof s.pack === "string" && PACKS[s.pack]) SND.pack = s.pack;
  if (typeof s.on === "boolean") SND.on = s.on;
  if (typeof s.preview === "boolean") SND.preview = s.preview;
  for (const p of PARAMS) {
    const v = s[p.key];
    if (typeof v === "number" && Number.isFinite(v)) (SND as unknown as Record<string, number>)[p.key] = Math.max(p.min, Math.min(p.max, Math.round(v)));
  }
}
