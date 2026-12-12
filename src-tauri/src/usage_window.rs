//! A single on-demand monitor. Closing it drops the webview and its subscriptions.
use crate::state::{now_ms, SharedApp};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const LABEL: &str = "usage";
static OPENING: Mutex<()> = Mutex::new(());

// Keep prompts, dialogue, filesystem metadata and full ledger entries out of this webview.
fn summary(snap: &Value) -> Value {
    let ledger = &snap["ledger"];
    let settings = &snap["settings"];
    json!({
        "ledger": {
            "revision": ledger["revision"], "todayTokens": ledger["todayTokens"],
            "date": ledger["date"], "todaySteps": ledger["todaySteps"],
            "activityBuckets": ledger["activityBuckets"], "partial": ledger["partial"]
        },
        "settings": {
            "reducedMotion": settings["reducedMotion"], "characterPack": settings["characterPack"],
            "manualQuota": settings["manualQuota"], "manualPercent": settings["manualPercent"],
            "manualWeeklyPercent": settings["manualWeeklyPercent"]
        },
        "quotaWindows": snap["quotaWindows"], "quotaForecast": snap["quotaForecast"],
        "webCompanion": {
            "online": snap["webCompanion"]["online"], "quota": snap["webCompanion"]["quota"]
        },
        "activity": snap["modelActivity"]["kind"], "waiting": snap["modelActivity"]["waitingUser"],
        "sourceOnline": snap["source"]["online"]
    })
}

pub fn notify(app: &AppHandle, snap: &Value) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.emit("widget://usage", summary(snap));
    }
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.close();
    }
}

fn dock(window: &WebviewWindow, right: bool) -> tauri::Result<()> {
    if let Some(screen) = window.current_monitor()? {
        let work = screen.work_area();
        let size = window.outer_size()?;
        let margin = (16.0 * screen.scale_factor()).round() as i32;
        let dx = work.size.width.saturating_sub(size.width) as i32;
        let dy = work.size.height.saturating_sub(size.height) as i32;
        let inset = margin.min(dx / 2);
        window.set_position(PhysicalPosition::new(
            work.position.x + if right { dx - inset } else { inset },
            work.position.y + margin.min(dy / 2),
        ))?;
    }
    Ok(())
}

// Runs on the blocking pool, never inside the WebView2 message callback.
pub fn open(app: AppHandle, state: Arc<SharedApp>, web: bool) -> Result<(), String> {
    let _guard = OPENING.lock().map_err(|e| e.to_string())?;
    if let Some(window) = app.get_webview_window(LABEL) {
        if web {
            let _ = window.emit("widget://usage-quota", ());
        }
        let _ = window.unminimize();
        let _ = window.show();
        return window.set_focus().map_err(|e| e.to_string());
    }
    let (dir, args, width, height) = {
        let rt = state.runtime.lock().unwrap();
        let work = rt
            .active_display
            .or_else(|| rt.displays.first().copied())
            .map(|d| d.dip_work);
        let w = work.map_or(388., |r| (r.width as f64 - 32.).clamp(300., 388.));
        let h = work.map_or(618., |r| (r.height as f64 - 32.).clamp(360., 618.));
        (rt.wv2_dir.clone(), rt.browser_args.clone(), w, h)
    };
    let url = if web {
        "src/renderer/usage.html#quota"
    } else {
        "src/renderer/usage.html"
    };
    let builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App(url.into()))
        .title("Catstella · 用量实况")
        .inner_size(width, height)
        .min_inner_size(300., 360.)
        .resizable(true)
        .transparent(true)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .visible(false)
        .center();
    #[cfg(windows)]
    let builder = builder.data_directory(dir).additional_browser_args(&args);
    #[cfg(not(windows))]
    let _ = (dir, args);
    let win = builder.build().map_err(|e| e.to_string())?;
    let _ = dock(&win, true);
    win.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn usage_panel(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<SharedApp>>,
    action: String,
) -> Result<Value, String> {
    if window.label() != LABEL {
        return Err("forbidden window".into());
    }
    let result = match action.as_str() {
        "read" => return Ok(summary(&state.build_snapshot())),
        "sessions" => {
            return Ok(state
                .runtime
                .lock()
                .unwrap()
                .ledger
                .recent_sessions(now_ms() as i64))
        }
        "settings" => {
            crate::settings_window::open_settings(&app, &state, "quota");
            Ok(())
        }
        "refresh" => {
            crate::trigger_host_quota_refresh(&app);
            Ok(())
        }
        "left" | "right" => dock(&window, action == "right"),
        "pin" | "unpin" => window.set_always_on_top(action == "pin"),
        "close" => window.close(),
        _ => return Err("unsupported usage action".into()),
    };
    result.map(|_| Value::Null).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitor_receives_only_its_read_model() {
        let snap = json!({
            "settings":{"piePromptPresets":["private"],"characterPack":"genai-pink"},
            "ledger":{"latest":{"sessionId":"private"},"revision":7,"todaySteps":4},
            "modelActivity":{"kind":"model-running","tools":["private"]},
            "quotaWindows":{"fiveHour":0}, "source":{"online":true,"path":"private"}
        });
        let view = summary(&snap);
        assert!(!view.to_string().contains("private"));
        assert_eq!(view["quotaWindows"]["fiveHour"], 0);
        assert_eq!(view["ledger"]["revision"], 7);
        assert_eq!(view["settings"]["characterPack"], "genai-pink");
    }
}
