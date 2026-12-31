#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Two windows onto cloud.hozza.dev, the full app and a small uploader under a
//! menu bar icon. They share one cookie store, so signing in once covers both.
//!
//! The pages draw their own title bar, and the only native commands they may call
//! are the ones that takes; see `allow_window_controls`.

#[cfg(target_os = "macos")]
mod macos;
mod nav;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};

use nav::Target;
use tauri::{
    ipc::CapabilityBuilder,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    utils::config::BackgroundThrottlingPolicy,
    webview::{DownloadEvent, NewWindowResponse},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

const MAIN: &str = "main";
const TRAY: &str = "tray";
const TRAY_SIZE: (f64, f64) = (360.0, 440.0);
/// What the uploader grows out of on a display without a notch: a slit under the
/// menu bar.
const NO_NOTCH: (f64, f64) = (100.0, 0.0);

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

struct State {
    base: Url,
    /// The window waiting for the browser to finish a sign-in.
    signing_in: Mutex<Option<String>>,
    /// Where each running download is going; macOS does not say so at the end.
    downloads: Mutex<HashMap<Url, PathBuf>>,
    /// Whether the uploader is open or opening. It stays visible while it closes.
    uploader_open: AtomicBool,
    /// Width and height of the notch it hangs from.
    notch: Mutex<(f64, f64)>,
}

fn base_url() -> Url {
    // Development only: a release build must not be redirected by its environment.
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("HOZZA_CLOUD_URL") {
        return url.parse().expect("HOZZA_CLOUD_URL is not a URL");
    }
    "https://cloud.hozza.dev".parse().unwrap()
}

/// The page a window opens on, and returns to after signing in.
fn home(label: &str) -> &'static str {
    if label == TRAY {
        "/tray"
    } else {
        "/"
    }
}

fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }

    let builder = web_window(app, label, app.state::<State>().base.join(home(label))?);
    let builder = if label == TRAY {
        // It must not hide when it loses focus: picking up a file in Finder
        // takes the focus away, right before the drop.
        builder
            .inner_size(TRAY_SIZE.0, TRAY_SIZE.1)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .decorations(false)
            .on_page_load(|window, _| clear_notch(&window))
            // As black as the notch, also before the page has loaded.
            .background_color(tauri::window::Color(0, 0, 0, 255))
            // Keep uploading at full speed while hidden.
            .background_throttling(BackgroundThrottlingPolicy::Disabled)
            .on_document_title_changed(|window, title| {
                if let Some(tray) = window.app_handle().tray_by_id(TRAY) {
                    let _ = tray.set_title(nav::progress(&title));
                }
            })
    } else {
        builder
            .inner_size(1200.0, 800.0)
            .min_inner_size(420.0, 480.0)
    };

    // Lets the page draw the title bar, but keeps what a frameless window would
    // lose: rounded corners, the shadow and resizing by the edges.
    #[cfg(target_os = "macos")]
    let builder = if label == TRAY {
        builder
    } else {
        builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
    };
    let builder = builder.initialization_script(format!("window.__HOZZA_WINDOW__ = \"{label}\""));

    let window = builder.build()?;
    #[cfg(target_os = "macos")]
    {
        if label == TRAY {
            macos::make_panel(&window)?;
        } else {
            macos::hide_buttons(&window)?;
        }
    }
    let handle = window.clone();
    window.on_window_event(move |event| {
        // Closing hides, so uploads go on and the session stays warm.
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            hide(&handle);
        }
    });
    Ok(window)
}

/// What every window has in common: where links go and how downloads work.
fn web_window<'a>(
    app: &'a AppHandle,
    label: &str,
    url: Url,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let (nav_app, open_app) = (app.clone(), app.clone());
    let nav_label = label.to_owned();

    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("Hozzacloud")
        .visible(false)
        .accept_first_mouse(true)
        .initialization_script("window.__HOZZA_DESKTOP__ = true")
        // Tauri's own handler would swallow drops before the page sees them.
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            let state = nav_app.state::<State>();
            let target = nav::classify(&state.base, url);
            if target == Target::SignIn {
                *state.signing_in.lock().unwrap() = Some(nav_label.clone());
            }
            if matches!(target, Target::SignIn | Target::Browser) {
                let _ = nav_app.opener().open_url(url.as_str(), None::<&str>);
            }
            target == Target::App
        })
        .on_new_window(move |url, _| {
            let app = open_app.clone();
            // Off the WebKit callback this runs in, as it may create a window.
            tauri::async_runtime::spawn(async move { open_link(&app, url) });
            NewWindowResponse::Deny
        })
        .on_download(|webview, event| {
            let app = webview.app_handle();
            let state = app.state::<State>();
            match event {
                DownloadEvent::Requested { url, destination } => {
                    let mut downloads = state.downloads.lock().unwrap();
                    downloads.insert(url, destination.clone());
                }
                DownloadEvent::Finished { url, success, .. } => {
                    let path = state.downloads.lock().unwrap().remove(&url);
                    if let (true, Some(path)) = (success, path) {
                        let _ = app.opener().reveal_item_in_dir(path);
                    }
                    close_downloader(webview.window().label(), app);
                }
                _ => {}
            }
            true
        })
}

/// A link that asked for a window of its own.
fn open_link(app: &AppHandle, url: Url) {
    let base = &app.state::<State>().base;
    match nav::classify(base, &url) {
        Target::App => {
            if let Some(url) = nav::as_download(&url) {
                let _ = download(app, url);
            } else {
                let _ = open_in_main(app, url);
            }
        }
        Target::Browser | Target::SignIn => {
            let _ = app.opener().open_url(url.as_str(), None::<&str>);
        }
        Target::Blocked => {}
    }
}

fn open_in_main(app: &AppHandle, url: Url) -> Result {
    let Some(main) = app.get_webview_window(MAIN) else {
        let main = window(app, MAIN)?;
        main.navigate(url)?;
        return show(&main);
    };
    // Through the page's own router: loading a page would cancel its uploads.
    let path = serde_json::to_string(&match url.query() {
        Some(query) => format!("{}?{query}", url.path()),
        None => url.path().to_owned(),
    })?;
    let url = serde_json::to_string(url.as_str())?;
    main.eval(format!(
        "window.__HOZZA_OPEN__ ? window.__HOZZA_OPEN__({path}) : location.assign({url})"
    ))?;
    show(&main)
}

/// Downloads in a hidden window of its own.
///
/// Downloading a selection opens one link per file, a moment apart. Sent through
/// the main window, each navigation would cancel the one before it.
fn download(app: &AppHandle, url: Url) -> Result {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let label = format!("download-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    web_window(app, &label, url)
        // A download never finishes loading a page, so this was an error instead.
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                let _ = window.destroy();
            }
        })
        .build()?;
    Ok(())
}

fn hide(window: &WebviewWindow) {
    // Hidden while in full screen, a window leaves an empty black Space behind.
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        let window = window.clone();
        std::thread::spawn(move || {
            // macOS ignores the request until its animation is over.
            std::thread::sleep(Duration::from_secs(1));
            hide(&window);
        });
        return;
    }
    if window.label() == TRAY {
        return close_uploader(window);
    }
    let _ = window.hide();
    show_in_dock(window.app_handle(), false);
}

fn close_uploader(window: &WebviewWindow) {
    let state = window.state::<State>();
    if !state.uploader_open.swap(false, Ordering::Relaxed) {
        return;
    }
    morph(window, false);
    let window = window.clone();
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        std::thread::sleep(Duration::from_secs_f64(macos::CLOSING));
        // Unless it was opened again in the meantime.
        if !window
            .state::<State>()
            .uploader_open
            .load(Ordering::Relaxed)
        {
            let _ = window.hide();
        }
    });
}

/// Animates the uploader out of the notch or back into it.
fn morph(window: &WebviewWindow, open: bool) {
    #[cfg(target_os = "macos")]
    {
        let notch = *window.state::<State>().notch.lock().unwrap();
        let handle = window.clone();
        let _ = window.run_on_main_thread(move || {
            let _ = macos::morph(&handle, notch, open);
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, open);
}

/// Tells the uploader's page how much of its top the notch hides.
fn clear_notch(window: &WebviewWindow) {
    let (_, height) = *window.state::<State>().notch.lock().unwrap();
    let _ = window.eval(format!(
        "document.documentElement.style.setProperty('--notch', '{height}px')"
    ));
}

/// Lets our own site, and nothing else, move and close the two windows.
fn allow_window_controls(app: &AppHandle) -> Result {
    let site = app.state::<State>().base.join("/*")?;
    let capability = [
        "close",
        "minimize",
        "is-fullscreen",
        "set-fullscreen",
        "start-dragging",
        "internal-toggle-maximize",
    ]
    .iter()
    .fold(
        CapabilityBuilder::new("window-controls")
            .local(false)
            .remote(site.into())
            .windows([MAIN, TRAY]),
        |capability, name| capability.permission(format!("core:window:allow-{name}")),
    );
    app.add_capability(capability)?;
    Ok(())
}

fn close_downloader(label: &str, app: &AppHandle) {
    if label.starts_with("download-") {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.destroy();
        }
    }
}

fn show(window: &WebviewWindow) -> Result {
    let app = window.app_handle();
    if window.label() == MAIN {
        show_in_dock(app, true);
    }

    // Go home if the page never loaded (started offline), or if it is still on
    // the sign-in form, which the other window may have dealt with since.
    let base = &app.state::<State>().base;
    let settled = window
        .url()
        .is_ok_and(|url| url.origin() == base.origin() && url.path() != "/login");
    if !settled {
        window.navigate(base.join(home(window.label()))?)?;
    }

    bring_up(window)
}

fn bring_up(window: &WebviewWindow) -> Result {
    if window.label() == TRAY {
        let state = window.state::<State>();
        if !state.uploader_open.swap(true, Ordering::Relaxed) {
            morph(window, true);
        }
    }
    window.show()?;
    // Focusing activates the app, and macOS would leave a full-screen Space for
    // the main window. The uploader panel takes the keyboard without that.
    if window.label() == MAIN || cfg!(not(target_os = "macos")) {
        window.unminimize()?;
        window.set_focus()?;
    }
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Ok(main) = window(app, MAIN) {
        let _ = show(&main);
    }
}

/// With only the menu bar icon left there is no reason to sit in the Dock.
fn show_in_dock(app: &AppHandle, visible: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if visible {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    });
    #[cfg(not(target_os = "macos"))]
    let _ = (app, visible);
}

fn toggle_uploader(app: &AppHandle, icon: Rect) -> Result {
    let uploader = window(app, TRAY)?;
    if app.state::<State>().uploader_open.load(Ordering::Relaxed) {
        close_uploader(&uploader);
        return Ok(());
    }

    // Logical points throughout: displays of different scales share no physical
    // coordinates. `monitor_from_point` is no help, as on macOS it takes logical
    // points while the icon comes in physical ones.
    let (at, size) = (
        icon.position.to_physical::<f64>(1.0),
        icon.size.to_physical::<f64>(1.0),
    );
    for screen in app.available_monitors()? {
        let scale = screen.scale_factor();
        let at: LogicalPosition<f64> = at.to_logical(scale);
        let size: LogicalSize<f64> = size.to_logical(scale);
        let origin: LogicalPosition<f64> = screen.position().to_logical(scale);
        let area: LogicalSize<f64> = screen.size().to_logical(scale);
        if nav::holds_icon(at.into(), size.height, origin.into(), area.into()) {
            // Hanging from the notch where there is one, otherwise under the icon.
            #[cfg(target_os = "macos")]
            let notch = macos::notch(origin.x, area.width);
            #[cfg(not(target_os = "macos"))]
            let notch = None;
            *app.state::<State>().notch.lock().unwrap() = notch.unwrap_or(NO_NOTCH);
            clear_notch(&uploader);
            let (x, width, y) = match notch {
                Some(_) => (origin.x, area.width, origin.y),
                None => (at.x, size.width, at.y + size.height),
            };
            let x = nav::centre_under(x, width, TRAY_SIZE.0, origin.x, area.width);
            uploader.set_position(LogicalPosition::new(x, y))?;
            break;
        }
    }
    show(&uploader)
}

/// Back from the browser: let the page that started the sign-in finish it.
fn finish_sign_in(app: &AppHandle, link: &Url) -> Result {
    let Some(code) = nav::auth_code(link) else {
        return Ok(());
    };
    let state = app.state::<State>();
    // Nobody asked, so some website opened the link. Ignore it.
    let Some(label) = state.signing_in.lock().unwrap().take() else {
        return Ok(());
    };
    let window = window(app, &label)?;
    let mut url = state.base.join("/confirm")?;
    url.query_pairs_mut()
        .append_pair("code", &code)
        .append_pair("next", home(&label));
    window.navigate(url)?;
    bring_up(&window)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            // It would take over every click on a link that opens a new window,
            // and those are for `open_link`.
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .manage(State {
            base: base_url(),
            signing_in: Mutex::default(),
            downloads: Mutex::default(),
            uploader_open: AtomicBool::new(false),
            notch: Mutex::new(NO_NOTCH),
        })
        .setup(|app| {
            allow_window_controls(app.handle())?;

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    let _ = finish_sign_in(&handle, &url);
                }
            });

            let open = MenuItem::with_id(app, "open", "Open Hozzacloud", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            TrayIconBuilder::with_id(TRAY)
                .icon_templated(tauri::include_image!("icons/tray.png"))
                .tooltip("Upload to Hozzacloud")
                .menu(&Menu::with_items(app, &[&open, &quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        rect,
                        ..
                    } = event
                    {
                        let _ = toggle_uploader(tray.app_handle(), rect);
                    }
                })
                .build(app)?;

            show_main(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not start Hozzacloud")
        .run(|_app, _event| {
            // A click on the Dock icon.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_main(_app);
            }
        });
}
