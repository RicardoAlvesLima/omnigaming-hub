// SPDX-License-Identifier: GPL-3.0-or-later
//
// Criação de estilo: as perguntas que o assistente e o editor avançado
// compartilham. Cada pergunta lê e escreve um valor de um Theme (JSON puro),
// então o resultado sempre é um tema válido que dá para exportar.

import type { Accent, Theme } from "./theme";

export interface Opt { v: string; label: string; sub?: string }
export interface Question {
  id: string;
  group: "layout" | "style" | "motion";
  label: string;
  hint?: string;
  opts: (t: Theme) => Opt[];
  get: (t: Theme) => string;
  set: (t: Theme, v: string) => void;
  /** Posições mostradas no assistente (o editor avançado mostra todas). */
  quick?: number[];
}

export const PALETTES: { id: string; name: string; t: Partial<Theme["tokens"]> }[] = [
  { id: "noite", name: "Azul noite", t: { bg: "#13233A", panel: "#22395A", foot: "#0F1D31", text: "#EAF0F7", muted: "#B9C7D8", body: "#C9D5E3", dim: "#8FA3BC", line: "#3A5578" } },
  { id: "grafite", name: "Grafite", t: { bg: "#17181B", panel: "#26282D", foot: "#101113", text: "#F1F2F4", muted: "#C0C3C9", body: "#CFD2D8", dim: "#8F939B", line: "#40444C" } },
  { id: "violeta", name: "Violeta", t: { bg: "#1E1630", panel: "#33264F", foot: "#150F24", text: "#F2ECFA", muted: "#CBBFE0", body: "#D8CEEA", dim: "#9A8CB5", line: "#4D3C73" } },
  { id: "floresta", name: "Floresta", t: { bg: "#10241F", panel: "#1D3D35", foot: "#0B1A16", text: "#E8F4EF", muted: "#B5D1C6", body: "#C6DDD3", dim: "#85A99B", line: "#30594D" } },
  { id: "claro", name: "Claro", t: { bg: "#EEF1F6", panel: "#FFFFFF", foot: "#DDE3EC", text: "#14213A", muted: "#3C4B66", body: "#33425E", dim: "#5E6C86", line: "#C3CCDB" } },
];

export const ACCENTS: Accent[] = [
  { name: "Âmbar", c: "#FFC845", on: "#101820" },
  { name: "Ciano", c: "#5CD6F5", on: "#101820" },
  { name: "Coral", c: "#FF8A75", on: "#101820" },
  { name: "Lima", c: "#A6E36B", on: "#101820" },
  { name: "Rosa", c: "#FF7AB6", on: "#101820" },
  { name: "Lilás", c: "#B49CFF", on: "#101820" },
];

export const FONTS = [
  { id: "moderna", name: "Moderna", display: "Bahnschrift, 'Segoe UI Variable Display', 'Segoe UI', sans-serif", body: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif" },
  { id: "classica", name: "Clássica", display: "Georgia, 'Times New Roman', serif", body: "'Segoe UI', system-ui, sans-serif" },
  { id: "tecnica", name: "Técnica", display: "'Cascadia Mono', Consolas, 'DejaVu Sans Mono', monospace", body: "'Segoe UI', system-ui, sans-serif" },
];

const nearest = (list: number[], x: number) => String(list.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a)));
const nums = (list: number[], labels?: string[]): Opt[] => list.map((n, i) => ({ v: String(n), label: labels?.[i] ?? String(n) }));
const portrait = (t: Theme) => t.layout.shelves.card === "portrait";

export const QUESTIONS: Question[] = [
  { id: "card", group: "layout", label: "Formato dos cartões", opts: () => [{ v: "landscape", label: "Largos", sub: "Capa horizontal" }, { v: "portrait", label: "Verticais", sub: "Capa de pôster" }],
    get: (t) => t.layout.shelves.card, set: (t, v) => {
      const was = portrait(t);
      t.layout.shelves.card = v as "landscape" | "portrait";
      if (portrait(t) !== was) t.layout.shelves.cardWidth = portrait(t) ? 210 : 300;
    } },
  { id: "hero", group: "layout", label: "Destaque no Início", opts: () => [{ v: "1", label: "Mostrar", sub: "Jogo grande no topo" }, { v: "0", label: "Esconder", sub: "Só prateleiras" }],
    get: (t) => (t.layout.blocks.includes("hero") ? "1" : "0"),
    set: (t, v) => { t.layout.blocks = t.layout.blocks.filter((b) => b !== "hero"); if (v === "1") t.layout.blocks.splice(Math.min(1, t.layout.blocks.length), 0, "hero"); if (v === "1" && t.layout.hero.height < 200) t.layout.hero.height = 360; } },
  { id: "heroH", group: "layout", label: "Altura do destaque", opts: () => nums([240, 300, 360, 420, 480]),
    get: (t) => nearest([240, 300, 360, 420, 480], t.layout.hero.height), set: (t, v) => { t.layout.hero.height = Number(v); } },
  { id: "heroArt", group: "layout", label: "Arte do destaque", opts: () => [{ v: "hero", label: "Panorâmica" }, { v: "landscape", label: "Do cartão" }],
    get: (t) => t.layout.hero.art, set: (t, v) => { t.layout.hero.art = v as "hero" | "landscape"; } },
  { id: "cardW", group: "layout", label: "Tamanho dos cartões", opts: (t) => (portrait(t) ? nums([170, 210, 250], ["Pequeno", "Médio", "Grande"]) : nums([240, 300, 360], ["Pequeno", "Médio", "Grande"])),
    get: (t) => nearest(portrait(t) ? [170, 210, 250] : [240, 300, 360], t.layout.shelves.cardWidth), set: (t, v) => { t.layout.shelves.cardWidth = Number(v); } },
  { id: "gap", group: "layout", label: "Espaço entre cartões", opts: () => nums([12, 22, 34], ["Compacto", "Normal", "Folgado"]),
    get: (t) => nearest([12, 22, 34], t.layout.shelves.gap), set: (t, v) => { t.layout.shelves.gap = Number(v); } },
  { id: "labels", group: "layout", label: "Títulos das prateleiras", opts: () => [{ v: "1", label: "Mostrar" }, { v: "0", label: "Esconder" }],
    get: (t) => (t.layout.shelves.labels ? "1" : "0"), set: (t, v) => { t.layout.shelves.labels = v === "1"; } },

  { id: "palette", group: "style", label: "Fundo e superfícies", opts: () => PALETTES.map((p) => ({ v: p.id, label: p.name })),
    get: (t) => PALETTES.find((p) => p.t.bg === t.tokens.bg)?.id ?? "noite",
    set: (t, v) => { Object.assign(t.tokens, PALETTES.find((p) => p.id === v)!.t); } },
  { id: "accent", group: "style", label: "Cor de destaque", opts: () => ACCENTS.map((a) => ({ v: a.c, label: a.name })),
    get: (t) => ACCENTS.find((a) => a.c === t.accents[0]?.c)?.c ?? ACCENTS[0].c,
    set: (t, v) => { const a = ACCENTS.find((x) => x.c === v)!; t.accents = [a, ...ACCENTS.filter((x) => x !== a)]; } },
  { id: "radius", group: "style", label: "Cantos", opts: () => nums([4, 8, 14, 20, 28], ["Retos", "Leves", "Normais", "Macios", "Redondos"]),
    get: (t) => nearest([4, 8, 14, 20, 28], t.tokens.radius), set: (t, v) => { t.tokens.radius = Number(v); } },
  { id: "font", group: "style", label: "Letras dos títulos", opts: () => FONTS.map((f) => ({ v: f.id, label: f.name })),
    get: (t) => FONTS.find((f) => f.display === t.tokens.fontDisplay)?.id ?? "moderna",
    set: (t, v) => { const f = FONTS.find((x) => x.id === v)!; t.tokens.fontDisplay = f.display; t.tokens.fontBody = f.body; } },

  { id: "focus", group: "motion", label: "Cartão em foco", opts: () => [{ v: "scale", label: "Crescer", sub: "Aumenta um pouco" }, { v: "lift", label: "Levantar", sub: "Sobe com sombra" }, { v: "glow", label: "Brilhar", sub: "Halo colorido" }],
    get: (t) => t.animation.focus, set: (t, v) => { t.animation.focus = v as Theme["animation"]["focus"]; } },
  { id: "bg", group: "motion", label: "Fundo", opts: () => [{ v: "none", label: "Parado" }, { v: "drift", label: "Animado", sub: "Manchas suaves" }, { v: "particles", label: "Partículas" }, { v: "art-blur", label: "Arte do jogo", sub: "Muda com o foco" }],
    get: (t) => t.animation.background, set: (t, v) => { t.animation.background = v as Theme["animation"]["background"]; } },
  { id: "speed", group: "motion", label: "Velocidade das animações", opts: () => nums([0, 90, 160, 260, 400], ["Desligada", "Rápida", "Normal", "Suave", "Lenta"]),
    get: (t) => nearest([0, 90, 160, 260, 400], t.animation.speed), set: (t, v) => { t.animation.speed = Number(v); }, quick: [1, 2, 3] },
];
QUESTIONS.find((q) => q.id === "gap")!.quick = [0, 1, 2];

export const q = (id: string) => QUESTIONS.find((x) => x.id === id)!;

export const STEPS: { name: string; title: string; text: string; qs: string[] }[] = [
  { name: "Ponto de partida", title: "Por onde começar?", text: "Escolha um tema como base. Você muda o que quiser nos próximos passos.", qs: [] },
  { name: "Layout", title: "Como as telas se organizam?", text: "A pré-visualização muda enquanto você escolhe.", qs: ["card", "hero", "gap"] },
  { name: "Cores", title: "Qual é a cara do app?", text: "Fundo e cor de destaque.", qs: ["palette", "accent"] },
  { name: "Movimento", title: "Como o app se mexe?", text: "Mova o direcional e veja o efeito na pré-visualização.", qs: ["focus", "bg", "speed"] },
  { name: "Salvar", title: "Seu estilo está pronto", text: "Salve para usar agora. Você pode refinar no ajuste avançado.", qs: [] },
];

export function cloneTheme(t: Theme): Theme { return JSON.parse(JSON.stringify(t)) as Theme; }

/** Valida um tema vindo de fora (arquivo salvo ou colado) antes de usar. */
export function isTheme(x: unknown): x is Theme {
  const t = x as Theme;
  return !!t && typeof t.id === "string" && typeof t.name === "string" && !!t.tokens && typeof t.tokens.bg === "string"
    && Array.isArray(t.accents) && t.accents.length > 0 && Array.isArray(t.layout?.blocks)
    && !!t.layout.hero && !!t.layout.shelves && !!t.animation && Array.isArray(t.tabs);
}

export const exportTheme = (t: Theme) => JSON.stringify(t, null, 2);
