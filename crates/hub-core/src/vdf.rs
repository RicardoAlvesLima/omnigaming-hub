// SPDX-License-Identifier: GPL-3.0-or-later

//! Leitor mínimo do formato KeyValues em texto da Valve (`.vdf`, `.acf`).

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Str(String),
    Obj(Obj),
}

/// Chaves em minúsculas: a Valve não é consistente com maiúsculas.
pub type Obj = BTreeMap<String, Value>;

impl Value {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            Value::Obj(_) => None,
        }
    }
    pub fn as_obj(&self) -> Option<&Obj> {
        match self {
            Value::Obj(o) => Some(o),
            Value::Str(_) => None,
        }
    }
    /// Segue um caminho de chaves, sem diferenciar maiúsculas.
    pub fn get_path(&self, path: &[&str]) -> Option<&Value> {
        let mut cur = self;
        for key in path {
            cur = cur.as_obj()?.get(&key.to_ascii_lowercase())?;
        }
        Some(cur)
    }
}

pub fn parse(text: &str) -> Result<Value, String> {
    let mut p = Parser { chars: text.chars().collect(), pos: 0 };
    let root = p.object(true)?;
    Ok(Value::Obj(root))
}

struct Parser {
    chars: Vec<char>,
    pos: usize,
}

impl Parser {
    fn skip(&mut self) {
        while self.pos < self.chars.len() {
            let c = self.chars[self.pos];
            if c.is_whitespace() {
                self.pos += 1;
            } else if c == '/' && self.chars.get(self.pos + 1) == Some(&'/') {
                while self.pos < self.chars.len() && self.chars[self.pos] != '\n' {
                    self.pos += 1;
                }
            } else if c == '[' {
                // condicionais como [$WIN32]: ignorados
                while self.pos < self.chars.len() && self.chars[self.pos] != ']' {
                    self.pos += 1;
                }
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn token(&mut self) -> Result<String, String> {
        self.skip();
        let mut out = String::new();
        if self.chars.get(self.pos) == Some(&'"') {
            self.pos += 1;
            while let Some(&c) = self.chars.get(self.pos) {
                self.pos += 1;
                match c {
                    '"' => return Ok(out),
                    '\\' => {
                        let n = self.chars.get(self.pos).copied().unwrap_or('\\');
                        self.pos += 1;
                        out.push(match n {
                            'n' => '\n',
                            't' => '\t',
                            other => other,
                        });
                    }
                    _ => out.push(c),
                }
            }
            Err("aspas sem fechamento".into())
        } else {
            while let Some(&c) = self.chars.get(self.pos) {
                if c.is_whitespace() || c == '{' || c == '}' || c == '"' {
                    break;
                }
                out.push(c);
                self.pos += 1;
            }
            if out.is_empty() {
                Err(format!("token esperado na posição {}", self.pos))
            } else {
                Ok(out)
            }
        }
    }

    fn object(&mut self, root: bool) -> Result<Obj, String> {
        let mut obj = Obj::new();
        loop {
            self.skip();
            match self.chars.get(self.pos) {
                None if root => return Ok(obj),
                None => return Err("'}' faltando".into()),
                Some('}') if !root => {
                    self.pos += 1;
                    return Ok(obj);
                }
                Some('}') => return Err("'}' sobrando".into()),
                _ => {}
            }
            let key = self.token()?.to_ascii_lowercase();
            self.skip();
            let value = if self.chars.get(self.pos) == Some(&'{') {
                self.pos += 1;
                Value::Obj(self.object(false)?)
            } else {
                Value::Str(self.token()?)
            };
            obj.insert(key, value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nested_objects_and_escapes() {
        let v = parse(
            r#"
            // comentário
            "AppState"
            {
                "appid"     "1145360"
                "name"      "Hades \"II\""
                "UserConfig" { "language" "brazilian" }
            }"#,
        )
        .unwrap();
        assert_eq!(v.get_path(&["appstate", "AppID"]).unwrap().as_str(), Some("1145360"));
        assert_eq!(v.get_path(&["AppState", "name"]).unwrap().as_str(), Some("Hades \"II\""));
        assert_eq!(
            v.get_path(&["AppState", "UserConfig", "language"]).unwrap().as_str(),
            Some("brazilian")
        );
    }

    #[test]
    fn rejects_unclosed_object() {
        assert!(parse(r#""a" { "b" "c" "#).is_err());
    }
}
