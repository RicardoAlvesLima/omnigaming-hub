// SPDX-License-Identifier: GPL-3.0-or-later
import { start } from "./app";

start().catch((e) => {
  document.getElementById("app")!.textContent = `Falha ao iniciar: ${e}`;
});
