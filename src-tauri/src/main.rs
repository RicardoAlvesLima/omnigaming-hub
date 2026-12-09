// SPDX-License-Identifier: GPL-3.0-or-later
// Sem janela de console no Windows em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    omnigaming_hub_lib::run()
}
