// SPDX-License-Identifier: GPL-3.0-or-later

//! Nomes de teclas usados nos perfis, com o código de cada sistema.

/// (nome, virtual-key do Windows, KEY_* do Linux, tecla estendida no Windows)
const TABLE: &[(&str, u16, u16, bool)] = &[
    ("esc", 0x1B, 1, false), ("1", 0x31, 2, false), ("2", 0x32, 3, false), ("3", 0x33, 4, false),
    ("4", 0x34, 5, false), ("5", 0x35, 6, false), ("6", 0x36, 7, false), ("7", 0x37, 8, false),
    ("8", 0x38, 9, false), ("9", 0x39, 10, false), ("0", 0x30, 11, false), ("backspace", 0x08, 14, false),
    ("tab", 0x09, 15, false), ("q", 0x51, 16, false), ("w", 0x57, 17, false), ("e", 0x45, 18, false),
    ("r", 0x52, 19, false), ("t", 0x54, 20, false), ("y", 0x59, 21, false), ("u", 0x55, 22, false),
    ("i", 0x49, 23, false), ("o", 0x4F, 24, false), ("p", 0x50, 25, false), ("enter", 0x0D, 28, false),
    ("ctrl", 0xA2, 29, false), ("a", 0x41, 30, false), ("s", 0x53, 31, false), ("d", 0x44, 32, false),
    ("f", 0x46, 33, false), ("g", 0x47, 34, false), ("h", 0x48, 35, false), ("j", 0x4A, 36, false),
    ("k", 0x4B, 37, false), ("l", 0x4C, 38, false), ("shift", 0xA0, 42, false), ("z", 0x5A, 44, false),
    ("x", 0x58, 45, false), ("c", 0x43, 46, false), ("v", 0x56, 47, false), ("b", 0x42, 48, false),
    ("n", 0x4E, 49, false), ("m", 0x4D, 50, false), ("alt", 0xA4, 56, false), ("space", 0x20, 57, false),
    ("f1", 0x70, 59, false), ("f2", 0x71, 60, false), ("f3", 0x72, 61, false), ("f4", 0x73, 62, false),
    ("f5", 0x74, 63, false), ("f6", 0x75, 64, false), ("f7", 0x76, 65, false), ("f8", 0x77, 66, false),
    ("f9", 0x78, 67, false), ("f10", 0x79, 68, false), ("f11", 0x7A, 87, false), ("f12", 0x7B, 88, false),
    ("home", 0x24, 102, true), ("up", 0x26, 103, true), ("pageup", 0x21, 104, true), ("left", 0x25, 105, true),
    ("right", 0x27, 106, true), ("end", 0x23, 107, true), ("down", 0x28, 108, true), ("pagedown", 0x22, 109, true),
    ("insert", 0x2D, 110, true), ("delete", 0x2E, 111, true),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyCodes {
    pub windows_vk: u16,
    pub linux: u16,
    pub extended: bool,
}

pub fn lookup(name: &str) -> Option<KeyCodes> {
    let n = name.to_ascii_lowercase();
    TABLE
        .iter()
        .find(|(k, ..)| *k == n)
        .map(|&(_, vk, lx, ext)| KeyCodes { windows_vk: vk, linux: lx, extended: ext })
}

pub fn all_names() -> impl Iterator<Item = &'static str> {
    TABLE.iter().map(|(n, ..)| *n)
}
