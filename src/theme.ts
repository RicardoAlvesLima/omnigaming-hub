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
