/** True inside the desktop app, which sets the flag before any page script runs. */
export function isDesktopApp(): boolean {
  return import.meta.client && (window as any).__HOZZA_DESKTOP__ === true
}
