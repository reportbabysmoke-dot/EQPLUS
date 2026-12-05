use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=icons/icon.ico");

    let git_hash = Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "dev".to_string());

    println!("cargo:rustc-env=EQPLUS_GIT_COMMIT={git_hash}");
    tauri_build::build()
}
