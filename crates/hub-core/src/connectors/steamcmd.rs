// SPDX-License-Identifier: GPL-3.0-or-later
//! Instalação de jogos pelo SteamCMD, numa pasta de biblioteca escolhida no Hub.
//!
//! A Steam não aceita pasta de destino em `steam://install`; o SteamCMD aceita
//! (`force_install_dir`). Apontando para a raiz de uma biblioteca, o jogo cai em
//! `<biblioteca>/steamapps/common` e o `appmanifest` em `<biblioteca>/steamapps`,
//! e a Steam enxerga o jogo como instalado.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "kind", content = "text", rename_all = "camelCase")]
pub enum CmdState {
    /// Em andamento; o texto é a última situação conhecida.
    Running(String),
    Failed(String),
}

pub struct SteamCmd {
    dir: PathBuf,
    state: Arc<Mutex<HashMap<String, CmdState>>>,
}

#[cfg(windows)]
const URL: &str = "https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip";
#[cfg(target_os = "macos")]
const URL: &str = "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_osx.tar.gz";
#[cfg(all(unix, not(target_os = "macos")))]
const URL: &str = "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz";

impl SteamCmd {
    pub fn new(config_dir: &Path) -> Self {
        Self { dir: config_dir.join("steamcmd"), state: Arc::default() }
    }

    pub fn status(&self, appid: &str) -> Option<CmdState> {
        self.state.lock().ok()?.get(appid).cloned()
    }

    pub fn clear(&self, appid: &str) {
        if let Ok(mut s) = self.state.lock() {
            s.remove(appid);
        }
    }

    fn exe(&self) -> PathBuf {
        self.dir.join(if cfg!(windows) { "steamcmd.exe" } else { "steamcmd.sh" })
    }

    fn set(state: &Mutex<HashMap<String, CmdState>>, appid: &str, v: CmdState) {
        if let Ok(mut s) = state.lock() {
            s.insert(appid.to_string(), v);
        }
    }

    /// Inicia a instalação em segundo plano e volta já; o andamento sai de `status`
    /// (mensagens/erros) e do `appmanifest` (bytes baixados).
    pub fn install(
        &self,
        appid: &str,
        account: &str,
        library: &Path,
        password: Option<String>,
    ) -> Result<(), String> {
        if appid.is_empty() || !appid.chars().all(|c| c.is_ascii_digit()) {
            return Err("appid inválido".into());
        }
        if account.is_empty() || !account.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)) {
            return Err("conta Steam inválida".into());
        }
        if !library.is_dir() {
            return Err(format!("pasta não encontrada: {}", library.display()));
        }
        if matches!(self.status(appid), Some(CmdState::Running(_))) {
            return Err("já está instalando".into());
        }
        let (dir, exe) = (self.dir.clone(), self.exe());
        let state = self.state.clone();
        let (appid, account, library) = (appid.to_string(), account.to_string(), library.to_path_buf());
        Self::set(&state, &appid, CmdState::Running("Preparando o SteamCMD…".into()));
        std::thread::spawn(move || {
            if let Err(e) = run(&dir, &exe, &state, &appid, &account, &library, password) {
                Self::set(&state, &appid, CmdState::Failed(e));
            } else if let Ok(mut s) = state.lock() {
                s.remove(&appid);
            }
        });
        Ok(())
    }
}

fn run(
    dir: &Path,
    exe: &Path,
    state: &Mutex<HashMap<String, CmdState>>,
    appid: &str,
    account: &str,
    library: &Path,
    password: Option<String>,
) -> Result<(), String> {
    if !exe.is_file() {
        download(dir)?;
    }
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    cmd.arg("+@ShutdownOnFailedCommand").arg("1");
    if password.is_none() {
        // Sem senha: só vale se o SteamCMD já guardou o login; senão falha em vez de travar.
        cmd.arg("+@NoPromptForPassword").arg("1");
    }
    cmd.arg("+force_install_dir").arg(library);
    cmd.arg("+login").arg(account);
    cmd.arg("+app_update").arg(appid).arg("validate");
    cmd.arg("+quit");
    let mut child = cmd.spawn().map_err(|e| format!("não consegui iniciar o SteamCMD: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        if let Some(p) = &password {
            let _ = writeln!(stdin, "{p}");
        }
        // stdin fica aberto até o fim (o SteamCMD pode perguntar algo); fecha ao sair do escopo.
        std::mem::forget(stdin);
    }
    let mut out = child.stdout.take().ok_or("sem saída do SteamCMD")?;
    let (mut buf, mut line, mut failure) = ([0u8; 4096], Vec::<u8>::new(), None::<String>);
    loop {
        let n = out.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b == b'\n' || b == b'\r' {
                if !line.is_empty() {
                    let text = String::from_utf8_lossy(&line).to_string();
                    if let Some(f) = classify(&text, state, appid) {
                        failure = Some(f);
                    }
                    line.clear();
                }
            } else {
                line.push(b);
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    match (status.success(), failure) {
        (_, Some(f)) => Err(f),
        (false, None) => Err(format!("o SteamCMD terminou com erro ({status})")),
        (true, None) => Ok(()),
    }
}

/// Traduz uma linha do SteamCMD: atualiza a situação e devolve o motivo se for falha.
fn classify(line: &str, state: &Mutex<HashMap<String, CmdState>>, appid: &str) -> Option<String> {
    let l = line.to_lowercase();
    let msg = if l.contains("invalid password") || l.contains("invalidpassword") {
        Some("Senha da Steam incorreta.")
    } else if l.contains("password") && l.contains("login failed") || l.contains("no cached credentials") {
        Some("O SteamCMD precisa da sua senha da Steam (só na primeira vez).")
    } else if l.contains("two-factor") || l.contains("steam guard") && l.contains("failed") {
        Some("O Steam Guard recusou o login. Aprove no app da Steam e tente de novo.")
    } else if l.contains("no subscription") {
        Some("Esta conta não tem este jogo.")
    } else if l.contains("disk write failure") || l.contains("not enough disk space") {
        Some("Sem espaço em disco ou sem permissão de escrita na pasta escolhida.")
    } else if l.contains("error!") && l.contains("failed to install app") {
        Some("O SteamCMD não conseguiu instalar o jogo.")
    } else {
        None
    };
    if let Some(m) = msg {
        return Some(m.into());
    }
    let running = if l.contains("confirm") && (l.contains("mobile") || l.contains("steam app")) {
        Some("Confirme o login no app Steam do celular.")
    } else if l.contains("logging in") {
        Some("Entrando na Steam…")
    } else if l.contains("update state") {
        Some("Baixando…")
    } else if l.contains("success! app") {
        Some("Concluindo…")
    } else {
        None
    };
    if let Some(r) = running {
        SteamCmd::set(state, appid, CmdState::Running(r.into()));
    }
    None
}

fn download(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .build()
        .into();
    let bytes = agent
        .get(URL)
        .call()
        .map_err(|e| format!("não consegui baixar o SteamCMD: {e}"))?
        .body_mut()
        .read_to_vec()
        .map_err(|e| format!("download do SteamCMD incompleto: {e}"))?;
    extract(&bytes, dir)
}

#[cfg(windows)]
fn extract(bytes: &[u8], dir: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    zip.extract(dir).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn extract(bytes: &[u8], dir: &Path) -> Result<(), String> {
    let gz = flate2::read::GzDecoder::new(bytes);
    tar::Archive::new(gz).unpack(dir).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st() -> Mutex<HashMap<String, CmdState>> {
        Mutex::default()
    }

    #[test]
    fn classifies_lines() {
        let s = st();
        assert!(classify("FAILED (Invalid Password)", &s, "1").unwrap().contains("incorreta"));
        assert!(classify("Update state (0x61) downloading, progress: 10", &s, "1").is_none());
        assert_eq!(s.lock().unwrap().get("1"), Some(&CmdState::Running("Baixando…".into())));
        assert!(classify("Please confirm the login in the Steam Mobile app", &s, "2").is_none());
        assert!(matches!(s.lock().unwrap().get("2"), Some(CmdState::Running(t)) if t.contains("celular")));
    }

    #[test]
    fn rejects_bad_input() {
        let c = SteamCmd::new(Path::new("/tmp"));
        assert!(c.install("1;x", "ric", Path::new("/tmp"), None).is_err());
        assert!(c.install("1", "ric ardo", Path::new("/tmp"), None).is_err());
        assert!(c.install("1", "ric", Path::new("/nao/existe"), None).is_err());
    }
}
