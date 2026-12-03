// Hide the console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// The desktop app is a window around the JNote web app (see tauri.conf.json), so it always runs the latest
// deployed version, signs in with Google exactly like the browser, and keeps its offline copy in the window's own storage.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running JNote");
}
