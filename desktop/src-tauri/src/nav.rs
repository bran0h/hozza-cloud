//! Decides where a URL belongs: in the app, in the system browser, or nowhere.

use tauri::Url;

#[derive(Debug, PartialEq)]
pub enum Target {
    App,
    /// Everything that is not ours, so the webview never turns into a browser.
    Browser,
    /// An OAuth start. Also the browser, but its answer comes back by deep link.
    SignIn,
    Blocked,
}

pub fn classify(base: &Url, url: &Url) -> Target {
    if url.origin() == base.origin() || is_storage(url) {
        return Target::App;
    }
    match url.scheme() {
        "about" | "blob" | "data" => Target::App,
        "https" | "http" if url.path() == "/auth/v1/authorize" => Target::SignIn,
        "https" | "http" | "mailto" => Target::Browser,
        _ => Target::Blocked,
    }
}

/// Files open and download through redirects to presigned R2 URLs.
fn is_storage(url: &Url) -> bool {
    url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|h| h.ends_with(".r2.cloudflarestorage.com"))
}

/// The OAuth code out of `hozzacloud://auth-callback?code=…`.
///
/// Any website can open that link, so nothing but a plain code gets through.
/// A foreign code fails later anyway, as it does not match our PKCE verifier.
pub fn auth_code(url: &Url) -> Option<String> {
    if url.scheme() != "hozzacloud" || url.host_str() != Some("auth-callback") {
        return None;
    }
    let (_, code) = url.query_pairs().find(|(key, _)| key == "code")?;
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    (!code.is_empty() && code.len() <= 256 && code.chars().all(plain)).then(|| code.into_owned())
}

/// A file route opened in a new window, as a URL that is sure to download:
/// shown inline, it would leave an invisible window holding a document.
pub fn as_download(url: &Url) -> Option<Url> {
    if !url.path().starts_with("/api/") {
        return None;
    }
    let mut url = url.clone();
    if url.path().ends_with("/url") && !url.query_pairs().any(|(key, _)| key == "download") {
        url.query_pairs_mut().append_pair("download", "1");
    }
    Some(url)
}

/// `↑ 45% · hozza cloud` → `45%`. The page reports progress in its title.
pub fn progress(title: &str) -> Option<&str> {
    title.strip_prefix("↑ ")?.split(' ').next()
}

/// Whether a menu bar icon is on this display, given both in its logical points.
///
/// Position alone is ambiguous: read at the wrong scale, an icon on a Retina
/// laptop can land on the monitor beside it. Its height settles that, since at
/// the wrong scale it is half or double what a menu bar can be.
pub fn holds_icon(at: (f64, f64), height: f64, origin: (f64, f64), area: (f64, f64)) -> bool {
    (origin.0..origin.0 + area.0).contains(&at.0)
        && (origin.1..origin.1 + area.1).contains(&at.1)
        && (18.0..=42.0).contains(&height)
}

/// Left edge that centres a window under the icon without leaving the screen.
pub fn centre_under(icon_x: f64, icon_w: f64, win_w: f64, screen_x: f64, screen_w: f64) -> f64 {
    let max = (screen_x + screen_w - win_w).max(screen_x);
    (icon_x + icon_w / 2.0 - win_w / 2.0).clamp(screen_x, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    fn target(s: &str) -> Target {
        classify(&url("https://cloud.hozza.dev"), &url(s))
    }

    #[test]
    fn keeps_the_app_and_its_storage_inside() {
        assert_eq!(target("https://cloud.hozza.dev/drive"), Target::App);
        assert_eq!(
            target("https://abc.r2.cloudflarestorage.com/f"),
            Target::App
        );
        assert_eq!(target("about:blank"), Target::App);
    }

    #[test]
    fn sends_everything_else_out() {
        assert_eq!(target("https://auth.hozza.dev/"), Target::Browser);
        assert_eq!(target("https://cloud.hozza.dev.evil.com/"), Target::Browser);
        assert_eq!(
            target("https://evilr2.cloudflarestorage.com/"),
            Target::Browser
        );
        assert_eq!(target("http://cloud.hozza.dev/"), Target::Browser);
        assert_eq!(target("file:///etc/passwd"), Target::Blocked);
        assert_eq!(
            target("https://supabase.hozza.dev/auth/v1/authorize?provider=google"),
            Target::SignIn
        );
    }

    #[test]
    fn accepts_only_a_plain_code() {
        let code = |s| auth_code(&url(s));
        assert_eq!(
            code("hozzacloud://auth-callback?code=a-1_B").as_deref(),
            Some("a-1_B")
        );
        assert_eq!(code("hozzacloud://auth-callback?code="), None);
        assert_eq!(
            code("hozzacloud://auth-callback?code=a%26next%3D%2F%2Fevil"),
            None
        );
        assert_eq!(code("hozzacloud://other?code=abc"), None);
    }

    #[test]
    fn forces_file_routes_to_download() {
        let dl = |s| as_download(&url(s)).map(String::from);
        let done = "https://cloud.hozza.dev/api/files/1/url?download=1";
        assert_eq!(
            dl("https://cloud.hozza.dev/api/files/1/url").as_deref(),
            Some(done)
        );
        assert_eq!(dl(done).as_deref(), Some(done));
        assert_eq!(dl("https://cloud.hozza.dev/drive"), None);
    }

    #[test]
    fn reads_progress_from_the_title() {
        assert_eq!(progress("↑ 45% · hozza cloud"), Some("45%"));
        assert_eq!(progress("Uploader · hozza cloud"), None);
    }

    #[test]
    fn finds_the_display_with_the_icon() {
        // A Retina laptop, and an ordinary monitor to its right. The icon is at
        // physical (1864, 8), 48 high, on the laptop.
        let laptop = ((0.0, 0.0), (1512.0, 982.0));
        let monitor = ((1512.0, 0.0), (1920.0, 1080.0));
        assert!(holds_icon((932.0, 4.0), 24.0, laptop.0, laptop.1));
        assert!(!holds_icon((1864.0, 8.0), 48.0, monitor.0, monitor.1));
    }

    #[test]
    fn stays_on_screen() {
        assert_eq!(centre_under(500.0, 20.0, 360.0, 0.0, 1440.0), 330.0);
        assert_eq!(centre_under(1400.0, 20.0, 360.0, 0.0, 1440.0), 1080.0);
        // A second display to the left has negative coordinates.
        assert_eq!(centre_under(-1430.0, 20.0, 360.0, -1440.0, 1440.0), -1440.0);
    }
}
