// SPDX-License-Identifier: GPL-3.0-or-later

use std::path::Path;
use std::process::Command;

use crate::model::LaunchSpec;

/// Esquemas de URI que o Hub aceita abrir. Novos conectores acrescentam aqui.
const ALLOWED_SCHEMES: &[&str] = &["steam://", "ms-windows-store://", "shell:AppsFolder\\"];

#[derive(Debug, thiserror::Error)]
pub enum LaunchError {
    #[error("URI não permitida: {0}")]
    SchemeNotAllowed(String),
    #[error("executável não encontrado: {0}")]
    MissingExe(String),
    #[error("falha ao iniciar: {0}")]
    Spawn(#[from] std::io::Error),
}

pub fn launch(spec: &LaunchSpec) -> Result<(), LaunchError> {
    match spec {
        LaunchSpec::Uri { uri } => {
            if !ALLOWED_SCHEMES.iter().any(|s| uri.starts_with(s)) {
                return Err(LaunchError::SchemeNotAllowed(uri.clone()));
            }
            open_uri(uri)?;
        }
        LaunchSpec::Exe { path, args, working_dir } => {
            let exe = Path::new(path);
            if !exe.is_file() {
                return Err(LaunchError::MissingExe(path.clone()));
            }
            let dir = working_dir
                .as_deref()
                .map(Path::new)
                .or_else(|| exe.parent())
                .unwrap_or(Path::new("."));
            Command::new(exe).args(args).current_dir(dir).spawn()?;
        }
    }
    Ok(())
}

#[cfg(windows)]
fn open_uri(uri: &str) -> std::io::Result<()> {
    // explorer.exe repassa a URI ao programa registrado (a Steam), sem passar pelo cmd.
    Command::new("explorer.exe").arg(uri).spawn().map(|_| ())
}

#[cfg(target_os = "macos")]
fn open_uri(uri: &str) -> std::io::Result<()> {
    Command::new("open").arg(uri).spawn().map(|_| ())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_uri(uri: &str) -> std::io::Result<()> {
    Command::new("xdg-open").arg(uri).spawn().map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_unknown_scheme() {
        let r = launch(&LaunchSpec::Uri { uri: "file:///C:/Windows/System32/calc.exe".into() });
        assert!(matches!(r, Err(LaunchError::SchemeNotAllowed(_))));
    }

    #[test]
    fn refuses_missing_exe() {
        let r = launch(&LaunchSpec::Exe { path: "/nao/existe.exe".into(), args: vec![], working_dir: None });
        assert!(matches!(r, Err(LaunchError::MissingExe(_))));
    }
}
