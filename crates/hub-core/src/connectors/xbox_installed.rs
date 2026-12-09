// SPDX-License-Identifier: GPL-3.0-or-later

//! Jogos do app Xbox / Game Pass instalados neste PC, lidos do disco.
//!
//! O app Xbox instala cada jogo GDK em `<disco>\XboxGames\<Jogo>\Content`, e marca o disco com
//! o arquivo `.GamingRoot` (que guarda o nome da pasta). Dentro de `Content` ficam o
//! `appxmanifest.xml` (identidade do pacote) e o `MicrosoftGame.config` (nome do jogo).
//! Do manifesto sai o nome de família do pacote (PFN), que é a chave para abrir o jogo com
//! `shell:AppsFolder\<PFN>!<AppId>`, sem depender do app Xbox ou de APIs restritas.

use std::fs;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq)]
pub struct InstalledPackage {
    /// Nome de família do pacote, em minúsculas (chave de comparação).
    pub pfn: String,
    /// O mesmo nome com a caixa original, para montar o endereço de abertura.
    pub family: String,
    pub app_id: String,
    pub title: String,
    pub dir: PathBuf,
}

/// Valor de um atributo XML (`nome="valor"`) dentro de `text`, a partir de `from`.
fn attr(text: &str, from: usize, name: &str) -> Option<String> {
    let rest = &text[from..];
    let key = format!("{name}=\"");
    let mut start = 0;
    // exige que o atributo comece depois de um espaço (evita casar "SubName=")
    loop {
        let i = rest[start..].find(&key)? + start;
        if i == 0 || rest.as_bytes()[i - 1].is_ascii_whitespace() {
            let v = &rest[i + key.len()..];
            return Some(unescape(&v[..v.find('"')?]));
        }
        start = i + key.len();
    }
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

/// Fim da tag que começa em `from` (posição de `<`).
fn tag_end(text: &str, from: usize) -> usize {
    text[from..].find('>').map(|i| from + i).unwrap_or(text.len())
}

#[derive(Debug, PartialEq)]
pub struct Manifest {
    pub name: String,
    pub publisher: String,
    pub app_id: String,
}

pub fn parse_manifest(text: &str) -> Option<Manifest> {
    let id = text.find("<Identity")?;
    let id_tag = &text[..tag_end(text, id)];
    let name = attr(id_tag, id, "Name")?;
    let publisher = attr(id_tag, id, "Publisher")?;
    let app_id = text
        .find("<Application ")
        .and_then(|i| attr(&text[..tag_end(text, i)], i, "Id"))
        .unwrap_or_else(|| "Game".into());
    Some(Manifest { name, publisher, app_id })
}

/// `DefaultDisplayName` do `MicrosoftGame.config`, quando é um texto e não um recurso.
pub fn parse_display_name(config: &str) -> Option<String> {
    let i = config.find("<ShellVisuals")?;
    attr(&config[..tag_end(config, i)], i, "DefaultDisplayName").filter(|n| !n.is_empty() && !n.starts_with("ms-resource"))
}

/// Calcula o sufixo do PFN (hash do publicador), como o Windows faz:
/// SHA-256 do publicador em UTF-16LE, 8 primeiros bytes, em base32 de 13 letras.
pub fn publisher_id(publisher: &str) -> String {
    const ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
    let bytes: Vec<u8> = publisher.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let hash = Sha256::digest(bytes);
    let mut bits: u128 = 0;
    for b in &hash[..8] {
        bits = (bits << 8) | *b as u128;
    }
    bits <<= 1; // 64 bits viram 65 = 13 grupos de 5
    (0..13).map(|i| ALPHABET[((bits >> (60 - 5 * i)) & 31) as usize] as char).collect()
}

pub fn family_name(m: &Manifest) -> String {
    format!("{}_{}", m.name, publisher_id(&m.publisher))
}

/// Pasta que o app Xbox usa em `drive_root`, segundo o `.GamingRoot` (padrão `XboxGames`).
pub fn gaming_root_folder(drive_root: &Path) -> Option<PathBuf> {
    let bytes = fs::read(drive_root.join(".GamingRoot")).ok()?;
    let units: Vec<u16> = bytes
        .get(8..)
        .unwrap_or(&[])
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|u| *u != 0)
        .collect();
    let name = String::from_utf16(&units).ok().filter(|n| !n.is_empty()).unwrap_or_else(|| "XboxGames".into());
    // o caminho vem de um arquivo do disco: nunca sai da raiz do disco
    if name.contains("..") || name.starts_with(['/', '\\']) || name.contains(':') {
        return None;
    }
    Some(drive_root.join(name.replace('\\', "/")))
}

/// Discos que o app Xbox usa para jogos neste PC.
pub fn game_roots() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        ('A'..='Z')
            .filter_map(|d| gaming_root_folder(Path::new(&format!("{d}:\\"))))
            .filter(|p| p.is_dir())
            .collect()
    }
    #[cfg(not(windows))]
    {
        vec![]
    }
}

fn read_package(dir: &Path) -> Option<InstalledPackage> {
    let content = dir.join("Content");
    let manifest = parse_manifest(&fs::read_to_string(content.join("appxmanifest.xml")).ok()?)?;
    let title = fs::read_to_string(content.join("MicrosoftGame.config"))
        .ok()
        .and_then(|c| parse_display_name(&c))
        .or_else(|| dir.file_name().map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_else(|| manifest.name.clone());
    let family = family_name(&manifest);
    Some(InstalledPackage { pfn: family.to_lowercase(), family, app_id: manifest.app_id, title, dir: dir.to_path_buf() })
}

/// Pacotes instalados nas pastas `roots` (cada uma com uma pasta por jogo).
pub fn scan(roots: &[PathBuf]) -> Vec<InstalledPackage> {
    let mut out = Vec::new();
    for root in roots {
        let Ok(rd) = fs::read_dir(root) else { continue };
        for e in rd.flatten() {
            if e.path().is_dir() {
                out.extend(read_package(&e.path()));
            }
        }
    }
    out
}

/// Pasta de um jogo em instalação: o app Xbox cria `<Título>` assim que começa a baixar.
pub fn find_dir_by_title(roots: &[PathBuf], title: &str) -> Option<PathBuf> {
    let want = normalize(title);
    if want.is_empty() {
        return None;
    }
    for root in roots {
        let Ok(rd) = fs::read_dir(root) else { continue };
        for e in rd.flatten() {
            let n = normalize(&e.file_name().to_string_lossy());
            if e.path().is_dir() && (n == want || n.starts_with(&want) || want.starts_with(&n) && n.len() > 4) {
                return Some(e.path());
            }
        }
    }
    None
}

fn normalize(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Soma dos tamanhos dos arquivos de `dir`, parando em `limit` entradas (disco lento).
pub fn dir_size(dir: &Path, limit: usize) -> u64 {
    let mut total = 0u64;
    let mut seen = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > limit {
                return total;
            }
            let Ok(md) = e.metadata() else { continue };
            if md.is_dir() {
                stack.push(e.path());
            } else {
                total += md.len();
            }
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publisher_hash_matches_known_package_family() {
        // Calculadora do Windows: Microsoft.WindowsCalculator_8wekyb3d8bbwe
        let p = "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US";
        assert_eq!(publisher_id(p), "8wekyb3d8bbwe");
    }

    const MANIFEST: &str = r#"<?xml version="1.0"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10">
  <Identity Name="Microsoft.Calculator" Publisher="CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US" Version="1.0.0.0" />
  <Applications><Application Id="App" Executable="x.exe"/></Applications></Package>"#;

    #[test]
    fn reads_manifest_identity_and_application() {
        let m = parse_manifest(MANIFEST).unwrap();
        assert_eq!(m.name, "Microsoft.Calculator");
        assert_eq!(m.app_id, "App");
        assert_eq!(family_name(&m), "Microsoft.Calculator_8wekyb3d8bbwe");
        assert!(parse_manifest("<Package/>").is_none());
    }

    #[test]
    fn display_name_ignores_resource_strings() {
        assert_eq!(parse_display_name(r#"<Game><ShellVisuals DefaultDisplayName="Forza &amp; Co" X="1"/></Game>"#).as_deref(), Some("Forza & Co"));
        assert_eq!(parse_display_name(r#"<ShellVisuals DefaultDisplayName="ms-resource:Name"/>"#), None);
    }

    #[test]
    fn gaming_root_reads_folder_name_and_rejects_escapes() {
        let tmp = tempfile::tempdir().unwrap();
        let mut bytes = b"RGBX\x01\x00\x00\x00".to_vec();
        bytes.extend("XboxGames\0".encode_utf16().flat_map(u16::to_le_bytes));
        fs::write(tmp.path().join(".GamingRoot"), &bytes).unwrap();
        assert_eq!(gaming_root_folder(tmp.path()), Some(tmp.path().join("XboxGames")));
        let mut evil = b"RGBX\x01\x00\x00\x00".to_vec();
        evil.extend("..\\Windows\0".encode_utf16().flat_map(u16::to_le_bytes));
        fs::write(tmp.path().join(".GamingRoot"), &evil).unwrap();
        assert_eq!(gaming_root_folder(tmp.path()), None);
    }

    #[test]
    fn scans_games_and_measures_install_in_progress() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("XboxGames");
        let game = root.join("Forza Horizon 5").join("Content");
        fs::create_dir_all(&game).unwrap();
        fs::write(game.join("appxmanifest.xml"), MANIFEST).unwrap();
        fs::write(game.join("MicrosoftGame.config"), r#"<ShellVisuals DefaultDisplayName="Forza Horizon 5"/>"#).unwrap();
        fs::create_dir_all(root.join("Halo Infinite")).unwrap(); // ainda baixando: sem manifesto
        fs::write(root.join("Halo Infinite").join("parte.bin"), vec![0u8; 1000]).unwrap();

        let roots = vec![root];
        let pk = scan(&roots);
        assert_eq!(pk.len(), 1);
        assert_eq!(pk[0].title, "Forza Horizon 5");
        assert_eq!(pk[0].app_id, "App");
        let dir = find_dir_by_title(&roots, "Halo Infinite").unwrap();
        assert_eq!(dir_size(&dir, 1000), 1000);
        assert!(find_dir_by_title(&roots, "Outro Jogo").is_none());
    }
}
