use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "macos"))]
use tauri::PhysicalPosition;
#[cfg(not(windows))]
use tauri::LogicalPosition;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, State, WebviewUrl,
    WebviewWindowBuilder,
};
use tokio::sync::Mutex;

use crate::pip_place::{self, Place, Screen};

const PIP_LABEL: &str = "harbor-pip";

#[derive(Debug, Clone)]
struct WindowSnapshot {
    #[cfg(windows)]
    place: crate::window_placement::Place,
    #[cfg(not(windows))]
    width: f64,
    #[cfg(not(windows))]
    height: f64,
    #[cfg(not(windows))]
    x: f64,
    #[cfg(not(windows))]
    y: f64,
    #[cfg(not(windows))]
    maximized: bool,
    always_on_top: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipSubtitle {
    pub url: String,
    pub lang: Option<String>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipSession {
    pub url: String,
    pub start_at_sec: f64,
    pub playing: bool,
    pub volume: f64,
    pub muted: bool,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub subtitles: Vec<PipSubtitle>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipExitState {
    pub position_sec: f64,
    pub playing: bool,
}

pub struct PipState {
    session: Arc<StdMutex<Option<PipSession>>>,
    snapshot: Arc<Mutex<Option<WindowSnapshot>>>,
    window_pip_active: Arc<AtomicBool>,
}

impl PipState {
    pub fn new() -> Self {
        Self {
            session: Arc::new(StdMutex::new(None)),
            snapshot: Arc::new(Mutex::new(None)),
            window_pip_active: Arc::new(AtomicBool::new(false)),
        }
    }
}

pub fn window_pip_is_active(app: &AppHandle) -> bool {
    app.try_state::<PipState>()
        .map(|s| s.window_pip_active.load(Ordering::SeqCst))
        .unwrap_or(false)
}

#[tauri::command]
pub async fn pip_open(
    app: AppHandle,
    state: State<'_, PipState>,
    session: PipSession,
) -> Result<(), String> {
    {
        let mut g = state.session.lock().map_err(|e| e.to_string())?;
        *g = Some(session);
    }

    if let Some(existing) = app.get_webview_window(PIP_LABEL) {
        let _ = existing.set_focus();
        let _ = app.emit_to(PIP_LABEL, "pip://session-replaced", ());
        return Ok(());
    }

    let app_for_window = app.clone();
    // WebView2 creation must run outside the UI event loop, as for the mpv PiP window.
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let url = WebviewUrl::App("index.html?pip=1".into());
        let builder = WebviewWindowBuilder::new(&app_for_window, PIP_LABEL, url)
            .title("Pier PiP")
            .inner_size(560.0, 360.0)
            .position(200.0, 200.0)
            .resizable(true)
            .always_on_top(true)
            .decorations(false)
            .skip_taskbar(false)
            .visible(true)
            .focused(true);
        let window = crate::browser_args::match_main(&app_for_window, builder)
            .build()
            .map_err(|e| format!("build: {e}"))?;
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let state = app_for_window.state::<PipState>();
                let had_session = state
                    .session
                    .lock()
                    .map(|mut session| session.take().is_some())
                    .unwrap_or(false);
                // pip_close takes the session first; OS close also releases it exactly once.
                if had_session {
                    let _ = app_for_window.emit_to(
                        "main",
                        "pip://closed",
                        PipExitState {
                            position_sec: 0.0,
                            playing: false,
                        },
                    );
                }
            }
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("pip window worker: {e}"))
    .and_then(|result| result);
    if result.is_err() {
        state.session.lock().map_err(|e| e.to_string())?.take();
    }
    result
}

#[tauri::command]
pub async fn pip_get_session(state: State<'_, PipState>) -> Result<Option<PipSession>, String> {
    let g = state.session.lock().map_err(|e| e.to_string())?;
    Ok(g.clone())
}

#[tauri::command]
pub async fn pip_close(
    app: AppHandle,
    state: State<'_, PipState>,
    exit: Option<PipExitState>,
) -> Result<(), String> {
    {
        let mut g = state.session.lock().map_err(|e| e.to_string())?;
        *g = None;
    }
    if let Some(w) = app.get_webview_window(PIP_LABEL) {
        w.close().map_err(|e| e.to_string())?;
    }
    if let Some(e) = exit {
        let _ = app.emit_to("main", "pip://closed", e);
    } else {
        let _ = app.emit_to(
            "main",
            "pip://closed",
            PipExitState {
                position_sec: 0.0,
                playing: false,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn pip_publish_state(app: AppHandle, exit: PipExitState) -> Result<(), String> {
    let _ = app.emit_to("main", "pip://state", exit);
    Ok(())
}

/// Positions are points on a Mac, where every screen shares them, and pixels elsewhere.
#[cfg(target_os = "macos")]
fn units(_scale: f64) -> f64 {
    1.0
}
#[cfg(not(target_os = "macos"))]
fn units(scale: f64) -> f64 {
    scale
}

fn screen_of(monitor: &tauri::Monitor) -> Screen {
    let scale = monitor.scale_factor();
    let by = scale / units(scale);
    Screen {
        x: monitor.position().x as f64 / by,
        y: monitor.position().y as f64 / by,
        width: monitor.size().width as f64 / by,
        height: monitor.size().height as f64 / by,
        scale: units(scale),
    }
}

/// Where the small window is now.
fn small_place(main: &tauri::WebviewWindow) -> Option<Place> {
    let scale = main.scale_factor().ok()?;
    let position = main.outer_position().ok()?;
    let size = main.inner_size().ok()?;
    let by = scale / units(scale);
    Some(Place {
        x: position.x as f64 / by,
        y: position.y as f64 / by,
        width: size.width as f64 / scale,
        height: size.height as f64 / scale,
    })
}

/// Makes the main window the small one: the picture's shape, so nothing but the picture is in it.
fn make_small(main: &tauri::WebviewWindow, shape: f64, last: Option<Place>) -> Result<Place, String> {
    let screens: Vec<Screen> = main
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(screen_of)
        .collect();
    let current = main.current_monitor().ok().flatten().map(|m| screen_of(&m)).unwrap_or(Screen {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
        scale: 1.0,
    });
    let place = pip_place::fit(&screens, current, shape, last);
    let (least_w, least_h) = pip_place::least(shape);
    main.set_min_size(Some(LogicalSize::new(least_w.min(place.width), least_h.min(place.height))))
        .map_err(|e| format!("set_min_size: {}", e))?;
    put_small(main, place)?;
    #[cfg(target_os = "macos")]
    if let Ok(ns) = main.ns_window() {
        let ptr = ns as i64;
        let _ = main.app_handle().run_on_main_thread(move || crate::pip_mac::keep_shape(ptr, Some(shape)));
    }
    Ok(place)
}

fn put_small(main: &tauri::WebviewWindow, place: Place) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    main.set_size(LogicalSize::new(place.width, place.height))
        .and_then(|_| main.set_position(LogicalPosition::new(place.x, place.y)))
        .map_err(|e| format!("place: {}", e))?;
    // The place first: on the screen it goes to, a point can be another number of pixels.
    #[cfg(not(target_os = "macos"))]
    main.set_position(PhysicalPosition::new(place.x.round() as i32, place.y.round() as i32))
        .and_then(|_| main.set_size(LogicalSize::new(place.width, place.height)))
        .map_err(|e| format!("place: {}", e))?;
    Ok(())
}

/// macOS takes a moment to leave full screen, and a window told its size meanwhile gets another one.
#[cfg(target_os = "macos")]
async fn out_of_fullscreen(app: &AppHandle, main: &tauri::WebviewWindow) -> Result<(), String> {
    let full = || async {
        let window = main.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(!crate::fullscreen::settled(&window));
        })
        .map_err(|e| format!("fullscreen state: {e}"))?;
        rx.await.map_err(|e| format!("fullscreen state: {e}"))
    };
    let frame = || (main.outer_position().ok(), main.outer_size().ok());
    let mut before = frame();
    let mut still = 0;
    for _ in 0..50 {
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
        let now = frame();
        still = if full().await? || now != before { 0 } else { still + 1 };
        before = now;
        // As large as the screen it is probably still on its way.
        let whole = main
            .current_monitor()
            .ok()
            .flatten()
            .is_some_and(|m| before.1.is_some_and(|s| s.height >= m.size().height));
        if still >= if whole { 14 } else { 4 } {
            return Ok(());
        }
    }
    Err("the window is still full screen".into())
}

/// `shape` is the picture's width through its height, `last` where the small window was the last
/// time, `was_full` whether the window left full screen for this just now.
#[tauri::command]
pub async fn window_pip_enter(
    app: AppHandle,
    state: State<'_, PipState>,
    shape: Option<f64>,
    last: Option<Place>,
    was_full: Option<bool>,
) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window missing".to_string())?;

    // Held to the end: a second press waits, and finds it small already. It never notes the small
    // size as the one to go back to.
    let mut saved = state.snapshot.lock().await;
    if saved.is_some() {
        let _ = app.emit_to("main", "pip://entered", ());
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    if was_full.unwrap_or(false) {
        out_of_fullscreen(&app, &main).await?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = was_full;

    let on_top = main.is_always_on_top().unwrap_or(false);

    #[cfg(windows)]
    let snapshot = {
        // Set first: un-maximizing and shrinking must not be kept as the window's own size.
        state.window_pip_active.store(true, Ordering::SeqCst);
        let Some(place) = crate::window_placement::take_place(&main) else {
            state.window_pip_active.store(false, Ordering::SeqCst);
            return Err("main window place unknown".to_string());
        };
        WindowSnapshot {
            place,
            always_on_top: on_top,
        }
    };
    #[cfg(not(windows))]
    let snapshot = {
        let scale = main.scale_factor().unwrap_or(1.0);
        let size = main
            .outer_size()
            .map_err(|e| format!("outer_size: {}", e))?
            .to_logical::<f64>(scale);
        let pos = main
            .outer_position()
            .map_err(|e| format!("outer_position: {}", e))?
            .to_logical::<f64>(scale);
        WindowSnapshot {
            width: size.width,
            height: size.height,
            x: pos.x,
            y: pos.y,
            maximized: main.is_maximized().unwrap_or(false),
            always_on_top: on_top,
        }
    };
    #[cfg(not(windows))]
    let maximized = snapshot.maximized;
    *saved = Some(snapshot);

    #[cfg(not(windows))]
    {
        state.window_pip_active.store(true, Ordering::SeqCst);
        if maximized {
            let _ = main.unmaximize();
        }
    }

    main.set_always_on_top(true)
        .map_err(|e| format!("set_always_on_top: {}", e))?;
    let place = make_small(&main, pip_place::shape(shape), last)?;
    let _ = main.set_focus();

    #[cfg(target_os = "macos")]
    {
        if let Ok(ns) = main.ns_window() {
            let ptr = ns as i64;
            let _ = app.run_on_main_thread(move || crate::pip_mac::enter_pip_window(ptr));
            // tauri #5566: in RELEASE builds macOS resets the window level + collection
            // behavior shortly after the resize, so a single set doesn't make the window
            // float over other apps. Re-assert it for ~1.5s, stopping early if PiP exits.
            let app2 = app.clone();
            let active = state.window_pip_active.clone();
            let window = main.clone();
            std::thread::spawn(move || {
                for round in 0..8 {
                    std::thread::sleep(std::time::Duration::from_millis(180));
                    if !active.load(Ordering::SeqCst) {
                        break;
                    }
                    let p = ptr;
                    let _ = app2.run_on_main_thread(move || crate::pip_mac::enter_pip_window(p));
                    // The end of leaving full screen can give it its large size back once more.
                    if round < 4 && small_place(&window).is_some_and(|now| now.width > place.width * 1.4) {
                        let _ = put_small(&window, place);
                    }
                }
            });
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = place;

    let _ = app.emit_to("main", "pip://entered", ());

    Ok(())
}

/// The picture got another shape: it is only known now, or the next episode has another one.
#[tauri::command]
pub async fn window_pip_shape(app: AppHandle, state: State<'_, PipState>, shape: f64) -> Result<(), String> {
    let saved = state.snapshot.lock().await;
    let Some(main) = app.get_webview_window("main").filter(|_| saved.is_some()) else {
        return Ok(());
    };
    make_small(&main, pip_place::shape(Some(shape)), small_place(&main)).map(|_| ())
}

/// Gives back where the small window was, for the next time.
#[tauri::command]
pub async fn window_pip_exit(app: AppHandle, state: State<'_, PipState>) -> Result<Option<Place>, String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window missing".to_string())?;

    let mut held = state.snapshot.lock().await;
    let Some(s) = held.take() else {
        // Not small: the window is left as it is.
        let _ = app.emit_to("main", "pip://exited", ());
        return Ok(None);
    };
    let place = small_place(&main);
    #[cfg(not(windows))]
    state.window_pip_active.store(false, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    if let Ok(ns) = main.ns_window() {
        let ptr = ns as i64;
        let _ = app.run_on_main_thread(move || crate::pip_mac::keep_shape(ptr, None));
    }
    let _ = main.set_always_on_top(s.always_on_top || crate::tray::always_on_top_pref());
    #[cfg(windows)]
    crate::window_placement::put_back(&main, s.place);
    #[cfg(not(windows))]
    {
        let _ = main.set_size(LogicalSize::new(s.width.max(960.0), s.height.max(600.0)));
        let _ = main.set_position(LogicalPosition::new(s.x, s.y));
        let _ = main.set_min_size(Some(LogicalSize::new(960.0, 600.0)));
        if s.maximized {
            let _ = main.maximize();
        }
    }
    // Only now: the small size on its way back is not to be kept.
    #[cfg(windows)]
    state.window_pip_active.store(false, Ordering::SeqCst);
    let _ = main.set_focus();

    #[cfg(target_os = "macos")]
    {
        if let Ok(ns) = main.ns_window() {
            let ptr = ns as i64;
            let _ = app.run_on_main_thread(move || crate::pip_mac::exit_pip_window(ptr));
            // Mirror the enter re-assert so the restored normal level sticks too; stop if
            // the user re-enters PiP.
            let app2 = app.clone();
            let active = state.window_pip_active.clone();
            std::thread::spawn(move || {
                for _ in 0..3 {
                    std::thread::sleep(std::time::Duration::from_millis(160));
                    if active.load(Ordering::SeqCst) {
                        break;
                    }
                    let p = ptr;
                    let _ = app2.run_on_main_thread(move || crate::pip_mac::exit_pip_window(p));
                }
            });
        }
    }

    let _ = app.emit_to("main", "pip://exited", ());
    Ok(place)
}
