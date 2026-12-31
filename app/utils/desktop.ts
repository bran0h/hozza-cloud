/** True inside the desktop app, which sets the flag before any page script runs. */
export function isDesktopApp(): boolean {
  return import.meta.client && (window as any).__HOZZA_DESKTOP__ === true
}

export type DesktopWindow = 'main' | 'tray'

/**
 * Which of the desktop app's windows this is, when that window has no title bar
 * and the page has to draw one. Null in a browser, and in version 0.1 of the app,
 * which still had a native title bar.
 */
export function framelessWindow(): DesktopWindow | null {
  return (import.meta.client && (window as any).__HOZZA_WINDOW__) || null
}

type WindowCommand = 'close' | 'minimize' | 'is_fullscreen' | 'set_fullscreen'

/** The few window commands the app allows; see `allow_window_controls` in main.rs. */
export function windowCommand<T = void>(cmd: WindowCommand, args?: object): Promise<T> {
  return (window as any).__TAURI_INTERNALS__.invoke(`plugin:window|${cmd}`, args)
}
