#[tauri::command]
fn get_backend_name() -> &'static str {
    eqplus_audio::backend_name()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_backend_name])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
