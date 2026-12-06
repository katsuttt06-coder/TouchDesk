//! TouchDesk のネイティブ層。
//! 各機能は独立したモジュールに分け、1 機能の失敗がアプリ全体を止めないようにする。

mod audio;
mod display;
mod error;
pub mod sensors;
mod settings;
mod validate;

use std::sync::Arc;
use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let notify: audio::Notify = Arc::new(move |event: audio::AudioEvent| {
                // UI が閉じていても失敗は無視してよい
                let _ = handle.emit("audio://event", event);
            });
            app.manage(audio::AudioService::start(notify));
            let handle2 = app.handle().clone();
            let emit: sensors::Emit = Arc::new(move |s: &sensors::SensorSample| {
                let _ = handle2.emit("sensors://sample", s);
            });
            app.manage(sensors::SensorService::start(emit));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            audio::commands::audio_snapshot,
            audio::commands::audio_set_default,
            audio::commands::audio_set_volume,
            audio::commands::audio_set_mute,
            audio::commands::audio_peaks,
            audio::commands::audio_open_sound_settings,
            display::display_list_monitors,
            display::display_apply,
            display::display_set_no_activate,
            sensors::sensors_configure,
            sensors::sensors_latest,
            settings::settings_load,
            settings::settings_save,
            settings::layout_export,
            settings::layout_import,
        ])
        .run(tauri::generate_context!())
        .expect("TouchDesk の起動に失敗しました");
}
