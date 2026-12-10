// SPDX-License-Identifier: GPL-3.0-or-later
//
// Um tema muda cores E layout: quais blocos aparecem e em que ordem, formato
// dos cartões, abas e prateleiras, animação de foco e animação de fundo.
// Temas são JSON puros, para no futuro serem importados e compartilhados.

import vitrine from "./themes/vitrine.json";
import poster from "./themes/poster.json";
import cinema from "./themes/cinema.json";
import contraste from "./themes/alto-contraste.json";

export type Block = "header" | "hero" | "shelves" | "footer";
export type Source = "recent" | "installed" | "all" | "notInstalled" | `connector:${string}`;

export interface Accent { name: string; c: string; on: string }

export interface Theme {
  id: string;
  name: string;
  /** Sobe quando o tema embutido muda de verdade. Estilos próprios guardam a versão da base. */
  version?: number;
  /** Ids antigos que este tema substitui. */
  replaces?: string[];
  /** Só em estilos próprios (`custom-`): de qual tema embutido saíram. */
  base?: { id: string; version: number };
  tokens: {
    bg: string; panel: string; foot: string; text: string; muted: string; body: string; dim: string; line: string;
    fontDisplay: string; fontBody: string; radius: number;
  };
  accents: Accent[];
  layout: {
    /** Ordem de cima para baixo. Blocos ausentes não aparecem. */
    blocks: Block[];
    hero: { height: number; art: "hero" | "landscape"; showDescription: boolean };
    shelves: { card: "landscape" | "portrait"; cardWidth: number; gap: number; labels: boolean };
  };
  animation: {
    focus: "scale" | "lift" | "glow";
    background: "none" | "drift" | "particles" | "art-blur";
    /** Duração base das transições, em ms. 0 desliga. */
    speed: number;
  };
  tabs: { name: string; rows: { label: string; source: Source; limit?: number }[] }[];
}

export const THEMES: Theme[] = [vitrine, poster, cinema, contraste] as Theme[];

/** Tema embutido que corresponde a um id salvo, seguindo `replaces`. Id desconhecido vira undefined. */
export function resolveBuiltin(id: unknown): Theme | undefined {
  if (typeof id !== "string") return undefined;
  const builtin = THEMES.filter((t) => !t.id.startsWith("custom-"));
  return builtin.find((t) => t.id === id) ?? builtin.find((t) => t.replaces?.includes(id));
}

export const baseOf = (t: Theme): { id: string; version: number } => t.base ?? { id: t.id, version: t.version ?? 1 };

/** Tema embutido mais novo que a base de um estilo próprio, se houver. */
export function newerBase(t: Theme): Theme | undefined {
  if (!t.id.startsWith("custom-") || !t.base) return undefined;
  const b = resolveBuiltin(t.base.id);
  return b && (b.version ?? 1) > t.base.version ? b : undefined;
}

export function applyTokens(theme: Theme, accent: Accent) {
  const s = document.documentElement.style;
  const t = theme.tokens;
  const vars: Record<string, string> = {
    "--bg": t.bg, "--panel": t.panel, "--foot": t.foot, "--text": t.text, "--muted": t.muted,
    "--body": t.body, "--dim": t.dim, "--line": t.line, "--acc": accent.c, "--onacc": accent.on,
    "--font-display": t.fontDisplay, "--font-body": t.fontBody, "--radius": `${t.radius}px`,
    "--speed": `${theme.animation.speed}ms`,
    "--hero-h": `${theme.layout.hero.height}px`,
    "--card-w": `${theme.layout.shelves.cardWidth}px`,
    "--card-gap": `${theme.layout.shelves.gap}px`,
  };
  for (const [k, v] of Object.entries(vars)) s.setProperty(k, v);
  document.body.dataset.focus = theme.animation.focus;
  document.body.dataset.card = theme.layout.shelves.card;
}
