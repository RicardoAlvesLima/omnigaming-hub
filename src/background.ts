// SPDX-License-Identifier: GPL-3.0-or-later
// Animações de fundo escolhidas pelo tema.

import type { Theme } from "./theme";

const el = () => document.getElementById("bg")!;
let raf = 0;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setBackground(theme: Theme, off = false): void {
  cancelAnimationFrame(raf);
  const bg = el();
  bg.innerHTML = "";
  const mode = (reduced() || off) && theme.animation.background !== "art-blur" ? "none" : theme.animation.background;
  bg.dataset.mode = mode;
  if (mode === "drift") {
    bg.innerHTML = '<div class="drift a"></div><div class="drift b"></div>';
  } else if (mode === "art-blur") {
    bg.innerHTML = '<img class="blur" alt=""><img class="blur" alt="">';
  } else if (mode === "particles") {
    particles(bg);
  }
}

let front = 0;
/** No modo art-blur, a arte do jogo em foco vira o fundo, com fade cruzado. */
export function setBackgroundArt(url: string | null): void {
  const imgs = el().querySelectorAll<HTMLImageElement>("img.blur");
  if (imgs.length !== 2 || !url) return;
  el().dataset.art = "on";
  const cur = imgs[front];
  if (cur.dataset.src === url) return;
  const next = imgs[1 - front];
  next.onload = () => { next.classList.add("on"); cur.classList.remove("on"); front = 1 - front; };
  next.dataset.src = url;
  next.src = url;
}

/** Fora das telas de jogos o fundo fica neutro: tira a arte do último jogo em foco. */
export function clearBackgroundArt(): void {
  el().dataset.art = "off";
  el().querySelectorAll<HTMLImageElement>("img.blur").forEach((i) => { i.classList.remove("on"); delete i.dataset.src; });
}

function particles(host: HTMLElement) {
  const c = document.createElement("canvas");
  host.appendChild(c);
  const ctx = c.getContext("2d")!;
  const fit = () => { c.width = innerWidth; c.height = innerHeight; };
  fit();
  addEventListener("resize", fit);
  const acc = getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() || "#fff";
  const dots = Array.from({ length: 70 }, () => ({
    x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 2.2, v: 0.00004 + Math.random() * 0.00012, p: Math.random() * 6.28,
  }));
  const step = (ts: number) => {
    raf = requestAnimationFrame(step);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = acc;
    for (const d of dots) {
      d.y -= d.v * 16;
      if (d.y < -0.02) { d.y = 1.02; d.x = Math.random(); }
      ctx.globalAlpha = 0.15 + 0.25 * (0.5 + 0.5 * Math.sin(ts / 900 + d.p));
      ctx.beginPath();
      ctx.arc(d.x * c.width + Math.sin(ts / 2400 + d.p) * 14, d.y * c.height, d.r, 0, 6.283);
      ctx.fill();
    }
  };
  raf = requestAnimationFrame(step);
}
