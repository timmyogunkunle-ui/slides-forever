//! Update from inside the app: ask GitHub for the latest release, download the new exe next to
//! this one, swap them, restart. Uses Windows' own curl.exe, so no extra libraries, and a file
//! fetched this way doesn't get the "Windows protected your PC" prompt.

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

const REPO: &str = "timmyogunkunle-ui/slides-forever";
const ASSET: &str = "SlidesForever.exe";

fn curl() -> Command {
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let exe = Path::new(&sys).join("System32").join("curl.exe");
    let mut c = Command::new(if exe.is_file() { exe } else { PathBuf::from("curl") });
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    c.args(["-sSfL", "--retry", "2", "-H", "User-Agent: SlidesForever"]);
    c
}

/// "v1.4.0" / "1.4" -> [1, 4, 0]
fn parse_version(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches(['v', 'V']).split('.').map(|p| p.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0)).collect()
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    let (a, b) = (parse_version(latest), parse_version(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

/// The old copy left behind by an update, e.g. "SlidesForever.old.exe".
fn old_path(exe: &Path) -> PathBuf {
    let stem = exe.file_stem().and_then(|s| s.to_str()).unwrap_or("SlidesForever");
    exe.with_file_name(format!("{stem}.old.exe"))
}

/// Delete the copy left by the last update (it can still be closing, so try for a few seconds).
pub fn clean_up_old() {
    let Ok(exe) = std::env::current_exe() else { return };
    let old = old_path(&exe);
    if !old.exists() {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..20 {
            if fs::remove_file(&old).is_ok() || !old.exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}

#[tauri::command]
pub async fn check_update() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(latest_info).await.map_err(|e| e.to_string())?
}

fn latest_info() -> Result<Value, String> {
    let out = curl()
        .args(["-H", "Accept: application/vnd.github+json", &format!("https://api.github.com/repos/{REPO}/releases/latest")])
        .output()
        .map_err(|e| format!("Could not check for updates: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach GitHub. Check the internet connection and try again.".into());
    }
    let r: Value = serde_json::from_slice(&out.stdout).map_err(|_| "GitHub sent an answer we couldn't read.".to_string())?;
    let latest = r["tag_name"].as_str().unwrap_or("").to_string();
    let current = env!("CARGO_PKG_VERSION").to_string();
    let asset = r["assets"].as_array().and_then(|a| a.iter().find(|x| x["name"].as_str() == Some(ASSET)));
    Ok(json!({
        "current": current,
        "latest": latest.trim_start_matches(['v', 'V']),
        "newer": !latest.is_empty() && is_newer(&latest, &current) && asset.is_some(),
        "notes": r["body"].as_str().unwrap_or(""),
        "url": asset.and_then(|a| a["browser_download_url"].as_str()),
        "size": asset.and_then(|a| a["size"].as_u64()).unwrap_or(0),
        "page": r["html_url"].as_str().unwrap_or(&format!("https://github.com/{REPO}/releases/latest")),
    }))
}

/// Download the new exe and put it in place of this one. Progress goes to the main window as
/// "update-progress" { done, total }. Afterwards `restart_app` starts the new version.
#[tauri::command]
pub async fn install_update(app: AppHandle, url: String, size: u64) -> Result<(), String> {
    if !url.starts_with("https://github.com/") && !url.starts_with("https://objects.githubusercontent.com/") {
        return Err("That download link isn't from GitHub.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = exe.parent().ok_or("Can't find the app's folder")?.to_path_buf();
        let tmp = dir.join("SlidesForever.download");
        let _ = fs::remove_file(&tmp);
        if fs::write(&tmp, b"").is_err() {
            return Err(format!(
                "Slides Forever can't save files in {}. Move SlidesForever.exe to a folder like Documents or Desktop and try again, or download the update from GitHub.",
                dir.display()
            ));
        }
        let mut child = curl().arg("-o").arg(&tmp).arg(&url).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let status = loop {
            let done = fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
            let _ = app.emit_to("main", "update-progress", json!({ "done": done, "total": size }));
            if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
                break s;
            }
            std::thread::sleep(Duration::from_millis(250));
        };
        let fail = |msg: &str| {
            let _ = fs::remove_file(&tmp);
            Err::<(), String>(msg.to_string())
        };
        if !status.success() {
            return fail("The download didn't finish. Check the internet connection and try again.");
        }
        let bytes = fs::read(&tmp).unwrap_or_default();
        if bytes.len() < 1_000_000 || &bytes[..2] != b"MZ" || (size > 0 && bytes.len() as u64 != size) {
            return fail("The downloaded file doesn't look right, so nothing was changed. Try again.");
        }
        drop(bytes);
        let _ = app.emit_to("main", "update-progress", json!({ "done": size, "total": size }));
        // Windows lets a running exe be renamed but not overwritten: move this one aside, put the new one in its place.
        let old = old_path(&exe);
        let _ = fs::remove_file(&old);
        fs::rename(&exe, &old).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("Couldn't replace the app: {e}")
        })?;
        if let Err(e) = fs::rename(&tmp, &exe) {
            let _ = fs::rename(&old, &exe); // put the old version back
            let _ = fs::remove_file(&tmp);
            return Err(format!("Couldn't replace the app: {e}"));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open a GitHub page in the default browser.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/") {
        return Err("Only GitHub links can be opened.".into());
    }
    Command::new("explorer.exe").arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Start the (new) exe and close this one.
#[tauri::command]
pub fn restart_app(app: AppHandle) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // current_exe can point at the renamed old file after an update; start the one with the original name.
    let name = exe.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let target = if name.ends_with(".old.exe") { exe.with_file_name(name.replace(".old.exe", ".exe")) } else { exe };
    Command::new(&target).spawn().map_err(|e| format!("Couldn't start the new version: {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions() {
        assert!(is_newer("v1.5.0", "1.4.0"));
        assert!(is_newer("1.4.1", "1.4.0"));
        assert!(is_newer("v2.0", "1.9.9"));
        assert!(!is_newer("v1.4.0", "1.4.0"));
        assert!(!is_newer("v1.3.9", "1.4.0"));
        assert!(!is_newer("", "1.4.0"));
    }
}

/// Talks to the real GitHub: `cargo test --release update -- --ignored`
#[cfg(test)]
mod online {
    use super::*;
    #[test]
    #[ignore]
    fn latest_release_downloads() {
        let info = latest_info().expect("release info");
        let url = info["url"].as_str().expect("exe asset");
        let size = info["size"].as_u64().unwrap();
        let dest = std::env::temp_dir().join("sf-update-test.exe");
        let ok = curl().arg("-o").arg(&dest).arg(url).status().unwrap().success();
        assert!(ok);
        let b = fs::read(&dest).unwrap();
        assert_eq!(b.len() as u64, size);
        assert_eq!(&b[..2], b"MZ");
        let _ = fs::remove_file(dest);
        println!("latest {} ({} bytes) ok", info["latest"], size);
    }
}
