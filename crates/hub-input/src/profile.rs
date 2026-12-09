// SPDX-License-Identifier: GPL-3.0-or-later

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::state::Btn;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub description: String,
    pub mode: Mode,
}

#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Mode {
    /// O Hub não mexe no controle.
    Off,
    /// Publica um controle Xbox virtual que repete o controle físico.
    Xinput,
    /// Converte o controle em teclado e mouse.
    KeyboardMouse(KbmMap),
}

/// O que um botão vira.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "lowercase")]
pub enum Output {
    Key(String),
    Mouse(MouseButtonOrd),
}

/// Botão do mouse.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MouseButtonOrd { Left, Right, Middle }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StickMap {
    None,
    /// Cada direção vira uma tecla (ex.: WASD).
    Keys { up: String, down: String, left: String, right: String },
    /// O analógico move o mouse. `speed` em pixels por segundo com o analógico no máximo.
    #[serde(rename_all = "camelCase")]
    Mouse { speed: f32, deadzone: f32, curve: f32 },
    /// Rolagem vertical, em "cliques" por segundo.
    Scroll { speed: f32 },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KbmMap {
    pub buttons: BTreeMap<Btn, Output>,
    pub left_stick: StickMap,
    pub right_stick: StickMap,
}

impl PartialOrd for Btn {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Btn {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        (*self as u8).cmp(&(*other as u8))
    }
}

fn key(k: &str) -> Output {
    Output::Key(k.into())
}

fn mouse(b: MouseButtonOrd) -> Output {
    Output::Mouse(b)
}

/// Perfis que vêm com o Hub.
pub fn builtin_profiles() -> Vec<Profile> {
    use Btn::*;
    use MouseButtonOrd as M;
    let map = |pairs: &[(Btn, Output)]| pairs.iter().cloned().collect::<BTreeMap<_, _>>();
    vec![
        Profile {
            id: "off".into(),
            name: "Desligado".into(),
            description: "O jogo recebe o controle como ele é.".into(),
            mode: Mode::Off,
        },
        Profile {
            id: "xinput".into(),
            name: "Controle Xbox virtual".into(),
            description: "Para jogos que só aceitam controle de Xbox (XInput).".into(),
            mode: Mode::Xinput,
        },
        Profile {
            id: "kbm-fps".into(),
            name: "Teclado e mouse: tiro".into(),
            description: "Analógico esquerdo = WASD, direito = mouse, gatilhos = cliques.".into(),
            mode: Mode::KeyboardMouse(KbmMap {
                buttons: map(&[
                    (A, key("space")), (B, key("ctrl")), (X, key("r")), (Y, key("e")),
                    (Lb, key("q")), (Rb, key("f")), (Ls, key("shift")), (Rs, key("v")),
                    (Back, key("tab")), (Start, key("esc")),
                    (Up, key("1")), (Right, key("2")), (Down, key("3")), (Left, key("4")),
                    (Lt, mouse(M::Right)), (Rt, mouse(M::Left)),
                ]),
                left_stick: StickMap::Keys { up: "w".into(), down: "s".into(), left: "a".into(), right: "d".into() },
                right_stick: StickMap::Mouse { speed: 1400.0, deadzone: 0.12, curve: 1.8 },
            }),
        },
        Profile {
            id: "kbm-point".into(),
            name: "Teclado e mouse: aponte e clique".into(),
            description: "Analógico esquerdo = mouse, A = clique, B = botão direito, direito = rolagem.".into(),
            mode: Mode::KeyboardMouse(KbmMap {
                buttons: map(&[
                    (A, mouse(M::Left)), (B, mouse(M::Right)), (X, mouse(M::Middle)), (Y, key("enter")),
                    (Start, key("esc")), (Back, key("tab")), (Lb, key("pageup")), (Rb, key("pagedown")),
                    (Up, key("up")), (Down, key("down")), (Left, key("left")), (Right, key("right")),
                    (Rt, mouse(M::Left)), (Lt, mouse(M::Right)),
                ]),
                left_stick: StickMap::Mouse { speed: 1100.0, deadzone: 0.12, curve: 2.0 },
                right_stick: StickMap::Scroll { speed: 12.0 },
            }),
        },
        Profile {
            id: "kbm-platform".into(),
            name: "Teclado: plataforma 2D".into(),
            description: "Direcional e analógico = setas, A = espaço, X = Z, B = X.".into(),
            mode: Mode::KeyboardMouse(KbmMap {
                buttons: map(&[
                    (A, key("space")), (B, key("x")), (X, key("z")), (Y, key("c")),
                    (Up, key("up")), (Down, key("down")), (Left, key("left")), (Right, key("right")),
                    (Start, key("enter")), (Back, key("esc")), (Lb, key("a")), (Rb, key("s")),
                ]),
                left_stick: StickMap::Keys { up: "up".into(), down: "down".into(), left: "left".into(), right: "right".into() },
                right_stick: StickMap::None,
            }),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys;

    #[test]
    fn builtin_profiles_use_only_known_keys_and_roundtrip_json() {
        for p in builtin_profiles() {
            if let Mode::KeyboardMouse(m) = &p.mode {
                let mut names: Vec<&String> = m.buttons.values().filter_map(|o| match o { Output::Key(k) => Some(k), _ => None }).collect();
                if let StickMap::Keys { up, down, left, right } = &m.left_stick {
                    names.extend([up, down, left, right]);
                }
                for n in names {
                    assert!(keys::lookup(n).is_some(), "tecla desconhecida {n} em {}", p.id);
                }
            }
            let json = serde_json::to_string(&p).unwrap();
            let back: Profile = serde_json::from_str(&json).unwrap();
            assert_eq!(back, p);
        }
    }
}
