// SPDX-License-Identifier: GPL-3.0-or-later
//
// Junta teclado e controle (Gamepad API do WebView2) em ações da interface.
// Esta camada só navega no Hub. A conversão de controles para XInput e o
// mapeamento para teclado/mouse dentro dos jogos ficam no serviço de entrada
// em Rust (fase seguinte), porque precisam funcionar com a janela do Hub fechada.

export type Action = "up" | "down" | "left" | "right" | "a" | "b" | "x" | "y" | "lb" | "rb" | "menu" | "view";

const KEYS: Record<string, Action> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Enter: "a", " ": "a", Escape: "b", Backspace: "b",
  y: "y", x: "x", c: "x", q: "lb", e: "rb", t: "menu", m: "menu", Tab: "view",
};
// Mapeamento "standard" do W3C, igual em controles Xbox, DualSense e genéricos.
const BUTTONS: Record<number, Action> = {
  0: "a", 1: "b", 2: "x", 3: "y", 4: "lb", 5: "rb", 8: "view", 9: "menu", 12: "up", 13: "down", 14: "left", 15: "right",
};
const REPEATABLE = new Set<Action>(["up", "down", "left", "right"]);
const FIRST_DELAY = 380;
const REPEAT_EVERY = 110;
const DEADZONE = 0.55;

export type PadKind = "xbox" | "playstation" | "none";

export interface InputCallbacks {
  onAction(a: Action): void;
  onPadChange(kind: PadKind, name: string): void;
}

export function startInput(cb: InputCallbacks): void {
  window.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    // Em campos de texto o teclado digita; só Escape sai.
    // Setas para cima/baixo saem do campo (senão o foco ficaria preso nele).
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && e.key !== "Escape" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const a = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
    if (!a) return;
    e.preventDefault();
    cb.onAction(a);
  });

  const prev: Record<number, boolean> = {};
  const held: Partial<Record<Action, { since: number; last: number }>> = {};
  let padId = "";

  const press = (a: Action, on: boolean, ts: number) => {
    const h = held[a];
    if (!on) { delete held[a]; return; }
    if (!h) { held[a] = { since: ts, last: ts }; cb.onAction(a); return; }
    if (REPEATABLE.has(a) && ts - h.since > FIRST_DELAY && ts - h.last > REPEAT_EVERY) {
      h.last = ts;
      cb.onAction(a);
    }
  };

  const loop = (ts: number) => {
    requestAnimationFrame(loop);
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p) => p && p.connected) ?? null;
    const id = gp?.id ?? "";
    if (id !== padId) {
      padId = id;
      cb.onPadChange(!gp ? "none" : /054c|dualsense|dualshock|wireless controller/i.test(id) ? "playstation" : "xbox", id);
    }
    if (!gp || !document.hasFocus()) return;

    const state: Partial<Record<Action, boolean>> = {};
    for (const k in BUTTONS) {
      const i = Number(k);
      const on = !!gp.buttons[i]?.pressed;
      if (on || prev[i]) state[BUTTONS[i]] = (state[BUTTONS[i]] ?? false) || on;
      prev[i] = on;
    }
    const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
    if (Math.max(Math.abs(ax), Math.abs(ay)) > DEADZONE) {
      const dir: Action = Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? "right" : "left") : (ay > 0 ? "down" : "up");
      state[dir] = true;
    }
    for (const a of Object.keys(held) as Action[]) if (!(a in state)) state[a] = false;
    for (const [a, on] of Object.entries(state) as [Action, boolean][]) press(a, on, ts);
  };
  requestAnimationFrame(loop);
}

export const GLYPHS = {
  xbox: { a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", menu: "☰", view: "⧉" },
  playstation: { a: "✕", b: "○", x: "□", y: "△", lb: "L1", rb: "R1", menu: "Options", view: "Create" },
} as const;
