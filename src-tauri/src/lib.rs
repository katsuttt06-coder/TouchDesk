//! TouchDesk のネイティブ層。
//! 各機能は独立したモジュールに分け、1 機能の失敗がアプリ全体を止めないようにする。

mod actions;
mod audio;
mod browser;
mod calendar;
pub mod claude_status;
mod cursor_guard;
mod discord;
mod display;
mod error;
pub mod sensors;
mod power;
mod secrets;
mod settings;
mod shell;
mod validate;
mod video;

use std::sync::Arc;
use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(calendar::CalendarState::default())
        .manage(actions::LauncherState::default())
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
            let handle3 = app.handle().clone();
            app.manage(discord::DiscordService::start(Arc::new(move |s: &discord::state::RpcState| {
                let _ = handle3.emit("discord://state", s);
            })));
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
            display::display_focus_for_input,
            cursor_guard::display_set_cursor_guard,
            cursor_guard::display_restore_cursor,
            sensors::sensors_configure,
            sensors::sensors_latest,
            claude_status::claude_sessions,
            claude_status::claude_hook_setup,
            calendar::calendar_status,
            calendar::calendar_set_client,
            calendar::calendar_sign_in,
            calendar::calendar_sign_out,
            calendar::calendar_list,
            calendar::calendar_events,
            calendar::calendar_open,
            discord::discord_status,
            discord::discord_open,
            discord::discord_send_keys,
            discord::discord_validate_keys,
            discord::discord_rpc,
            discord::discord_set_client,
            actions::action_open_url,
            actions::action_send_keys,
            actions::action_validate_keys,
            actions::launcher_list,
            actions::launcher_add,
            actions::launcher_remove,
            actions::launcher_run,
            power::power_action,
            video::video_open_window,
            browser::browser_open,
            browser::browser_set_bounds,
            browser::browser_command,
            browser::browser_close,
            browser::browser_set_zoom,
            settings::settings_load,
            settings::settings_save,
            settings::layout_export,
            settings::layout_import,
        ])
        .run(tauri::generate_context!())
        .expect("TouchDesk の起動に失敗しました");
}
