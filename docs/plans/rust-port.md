# Plan: Sticky Pigeon Desktop, Rust/Tauri 2 rewrite

Source: lean-planner, 2026-12-14. Inventory: `docs/port-inventory.md`. Decisions: ADR-009/010 in
`G:\saas-run\mattermost\architecture-record-document.md`.

## 1. Architecture
| Path | Crate | Role |
|---|---|---|
| `Cargo.toml` | workspace | members `crates/sp-core`, `src-tauri`, `ui`. `default-members` excludes `ui`. Dev profile `debug="line-tables-only"`, deps `debug=false` |
| `rust-toolchain.toml` | – | `channel="1.95.0"`, targets `wasm32-unknown-unknown`, clippy, rustfmt |
| `crates/sp-core/` | sp-core | Pure logic, no Tauri, native + wasm, unit-tested. Modules: `config server nav deeplink desktop_api unread ua downloads dto` |
| `src-tauri/` | sticky-pigeon (lib `sticky_pigeon_lib`) | `lib.rs state.rs views.rs commands.rs probe.rs ipc.rs notify.rs tray.rs deeplink.rs downloads.rs` |
| `ui/` | sp-ui | Leptos CSR via trunk → `ui/dist`. Calls Rust through `window.__TAURI__` (withGlobalTauri) via wasm-bindgen externs. Each component keeps its CSS in its own `.rs` file |
| `shim/desktop-api.js` | – | The only hand-written JS: init script for server webviews |
| `tools/build_icons.py` | – | Pillow: clean source art, tray/overlay PNGs, `cargo tauri icon` |
| `legacy-electron/` | – | Old Electron/TS code, reference only. Deleted after MVP acceptance |
| `gate.sh` | – | Repo gate |

**Windows and webviews:** one `main` window with the native title bar.
- **UI webview (`ui`):** Leptos, full size, at the bottom of the stack. It draws the top bar
  (`TOP_BAR_HEIGHT` = 40 px), modals, welcome and loading/error views.
- **Server webviews (`srv-<id>`):** one child webview per server in (0, 40, w, h−40). Only the
  active one is visible; switching tabs keeps each loaded. While a modal is open the active server
  webview is hidden (`set_overlay`). Layout is recomputed on Resized.
- **Shared WebView2 data dir:** all webviews use one data dir with identical args.
- **Pinned tauri:** multi-webview needs `unstable`, so tauri is pinned (`=2.x.y`).
  Window-per-server is the fallback only if SP1 P1–P3 fail.

**State** (`Mutex<AppState>`): `config_path`, `config`, `servers: Vec<ServerRuntime{id,name,url,
label,load,unread,mentions}>`, `active`, `overlay_open`, `downloads` (session), `pending_deeplink`,
`next_id`. Config: `%APPDATA%\com.stickypigeon.desktop\config.json` (Mattermost V4 subset, written
atomically). On first run, servers are imported once from `%APPDATA%\Mattermost\config.json` (v4 only).
Every change emits the full `UiState` snapshot.

**IPC**
| Direction | Name | Shape |
|---|---|---|
| UI → Rust (capability `main.json`, webview `ui` only) | `get_state` | → UiState |
| | `add_server(name,url)` | → Result<ServerView,String> |
| | `edit_server(id,name,url)`, `remove_server(id)` | → Result<(),String> |
| | `validate_server_url(url)` | → Validation{Ok{url}, SiteUrlMismatch{url,site_url}, NotMattermost, Unreachable{reason}, InvalidUrl{reason}, Duplicate} |
| | `switch_server(id)`, `set_overlay(open)`, `reload_server(id)` | → () |
| | `open_download(id)`, `show_download(id)`, `clear_downloads()` | → Result<(),String> |
| Server webview → Rust | `desktop_api(method, args)` | → Result<Value,String>. Runtime capability per server origin grants only this command |
| Rust → UI events | `state-changed` (UiState), `ui-command` (OpenSettings/AddServer) | |
| Rust → server webview | `eval("window.__stickyPigeon.dispatch(ch, json)")` | NOTIFICATION_CLICKED, DARK_MODE_CHANGE |

**How a `desktopAPI` call flows:**
1. The shim (main frame only, runs once, frozen object) calls `invoke('desktop_api', …)`.
2. Tauri's ACL checks the per-server runtime capability.
3. `sp_core::desktop_api::authorize(label, url, servers)` requires label `srv-<id>` and a current
   URL that belongs to that server.
4. `DesktopCall::parse` validates the arguments.
5. Rust dispatches the call.

The shim handles some calls locally, with no round trip to Rust: `on*`/`unregister`, history status
(Navigation API), history push echo, and a capture-phase keydown handler that forwards
Ctrl+1..9 / Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+, as `__shortcut`.

**MVP behaviour per method:**
- `getAppInfo` returns `{name:"Sticky Pigeon", version:"6.5.0"}`.
- `isDev` returns false.
- Dark mode follows the OS theme.
- `reactAppInitialized` marks the server Ready.
- `sendNotification` shows a toast; clicking it focuses the window, switches server and dispatches the click.
- `setUnreadsAndMentions` feeds the tab badges, tray and taskbar overlay.
- `onLogout` clears that server's counts.
- These are no-ops: onLogin, setSessionExpired, updateTheme, closeWindow, session attributes.
- `canPopout` and `canUsePopoutOption` return false.
- Calls, screen share, popout and metrics methods exist: invoke-type calls reject "unsupported",
  send-type calls do nothing.

**Navigation:**
- Top-level: any http(s) URL is allowed in-view (SSO redirects); `stickypigeon:` goes to the
  deep-link handler; `mailto:`/`tel:` go to the opener; everything else is blocked.
- New windows: a same-server internal path (not `/api/`) opens in-view; other http(s) URLs open
  in the system browser; everything else is blocked.

**Other behaviours:**
- **User-Agent:** `ua::compose` strips old tokens and appends `Mattermost/6.5.0 Electron/45.2.1`.
- **Downloads:** saved to `unique_path(Downloads, sanitize(name))`, with a toast when finished.
- **Zoom and history:** WebView2 built-in keys.
- **Spellcheck:** WebView2 default.

## 2. Spikes (example binaries print `SPIKE PASS|FAIL <check>`)
| Id | Box | Pass criteria | Fail → |
|---|---|---|---|
| SP1 multi-webview | 4h | P1 add_child ×3. P2 hide/show. P3 per-webview UA override contains both tokens. P4 init script runs before page scripts, main frame only. P5 navigation/new-window callbacks can cancel. P6 on_download sets destination, Finished fires, flyout suppressed. P7 cookies/localStorage survive restart. MANUAL: no flicker, overlay, resize, zoom | P1–P3 fail: ADR for window-per-server before T0. P5/P6 fail: shim fallback |
| SP2 remote IPC | 4h | Q1 a runtime capability lets 8801 invoke. Q2 8802 is rejected. Q3 `get_state` from 8801 is rejected. Q4 a late capability works. Q5 `url()` tracks pushState. Q6 an eval push reaches the page. Q7 keydown capture with textarea focus. Q8 Navigation API present | Q1/2 fail: wildcard capability + authorize. Q5: track origin from page-load events. Q7: AcceleratorKeyPressed sub-task. Q8: pushState patch |
| SP3 toast click | 3h | R1 shows as "Sticky Pigeon" after HKCU AUMID registration. R2 click callback within 2 s. R3 `silent` works | `windows` crate ToastNotification. Else no click navigation in MVP |

Tier-2 spikes later: request interception (pre-auth header, private-network block), cert/client
cert/basic-auth via WebView2 events, screen-share picker.

## 3. Waves (developer lanes A–D)
Verify templates (from the worktree root, shared `CARGO_TARGET_DIR=G:/saas-run/.cargo-target/desktop`):
- **V-core \<mod\>:** `cargo test -p sp-core <mod>:: && cargo clippy -p sp-core --all-targets -- -D warnings && cargo fmt --all --check`
- **V-ui:** `(cd ui && trunk build) && cargo clippy -p sp-ui --target wasm32-unknown-unknown -- -D warnings && cargo fmt --all --check`
- **V-app \<filter\>:** `(cd ui && trunk build) && cargo clippy -p sticky-pigeon --all-targets -- -D warnings && cargo test -p sticky-pigeon <filter> && cargo fmt --all --check`
- **Gate:** `bash gate.sh` = fmt check, trunk build, clippy (workspace minus ui), clippy ui wasm, test workspace minus ui.

Ownership rules:
- Only lane D edits `src-tauri/Cargo.toml`, `tauri.conf.json`, `build.rs`, `capabilities/`,
  `lib.rs`, `state.rs`, `dto.rs` and the ui shell.
- T0/U0 create stubs that other lanes then own.

| Wave | Id | Lane | Title | Size | Deps |
|---|---|---|---|---|---|
| W0 | W0.1 | orch | Toolchain: wasm32 target, prebuilt trunk + cargo-tauri in `G:\tools\bin`, disk | S | – |
| W0 | W0.2 | A | `git mv` Electron code → `legacy-electron/`; `.gitignore` += `/target`, `/ui/dist` | S | W0.1 |
| W0 | W0.3 | B | `tools/build_icons.py` → `src-tauri/icons/*`, tray `{normal,unread,mention}.png`, overlay `{dot,1..9,9plus}.png` | M | W0.1 |
| W0 | W0.4 | A | Workspace, toolchain file, `gate.sh`, sp-core skeleton, stub ui/src-tauri bins | S | W0.2 |
| W0 | C6 | D | `dto.rs` shared types + JSON snapshots | S | W0.4 |
| W0 | W0.5 | D | Leptos shell, theme CSS vars (exact hexes), DM Sans woff2 + OFL | M | W0.4 |
| W0 | W0.6 | D | Tauri shell: tauri pinned + unstable/tray-icon/image-png; plugins single-instance(deep-link), deep-link, opener, log, window-state; reqwest; winrt-notification, winreg; conf identity; capabilities; main window + ui child | M | W0.3, W0.5 |
| W1 | SP1 | A | Multi-webview spike | M | W0.6 |
| W1 | SP2 | C | Remote IPC spike (+ `examples/spike_page/index.html`) | L | W0.6 |
| W1 | SP3 | B | Toast spike | M | W0.6 |
| W1 | C1 | A | `config.rs`: load/save atomic/corrupt→rename/import_legacy v4 | M | W0.4 |
| W1 | C2 | B | `server.rs`: normalize_url, belongs_to (segment boundary), classify_probe, validate_new | M | C6 |
| W1 | C5 | C | `unread.rs ua.rs downloads.rs`: aggregate/overlay_key/badge_text, UA compose, sanitize (reserved names), unique_path | M | C6 |
| W1 | C3 | A | `deeplink.rs nav.rs` | M | C2 |
| W1 | C4 | B | `desktop_api.rs`: METHODS (=api-types:60-148), SHIM_LOCAL, DesktopCall::parse with limits, authorize | M | C2 |
| W1 | U0 | D | UI skeleton: app, typed ipc wrappers, component stubs, Modal ↔ set_overlay | M | W0.5, C6 |
| W2 | S1 | C | `shim/desktop-api.js` + `sp-core/tests/shim_contract.rs` (3 contract tests) | M | C4, SP2 |
| W2 | T0 | D | App skeleton + state, all 12 commands registered, persist tests | L | W0.6, C1, C6, SP1-3, U0 |
| W3 | T1 | A | `views.rs` server webviews | L | T0, S1, C3, C5 |
| W3 | T2 | B | `commands.rs probe.rs` (TcpListener stub tests) | M | T0, C2 |
| W3 | T3 | C | `ipc.rs` dispatcher (escape tests: quotes, `</script>`, U+2028) | M | T0, C4, S1 |
| W3 | T4 | B | `notify.rs` toasts + click | M | T0, SP3 |
| W3 | T5 | D | `tray.rs` tray, overlay, close-to-tray | M | T0, C5, W0.3 |
| W3 | T6 | A | `deeplink.rs` app wiring | S | T0, C3, T1 |
| W3 | T7 | C | `downloads.rs` | S | T0, C5 |
| W3 | U1 | C | Tab bar | M | U0, C5 |
| W3 | U2 | B | Server form / welcome / remove dialog | L | U0 |
| W3 | U3 | A | Loading/error view | S | U0 |
| W3 | U4 | C | Downloads dropdown | S | U0 |
| W3 | U5 | A | Settings | S | U0, U2 |
| W4 | X1 | A | Webapp SSO hand-off scheme → `stickypigeon:` (`webapp/channels/src/components/desktop_auth_token.tsx:84-86`) | S | – |
| W4 | P1 | D | NSIS per-user installer, unsigned | M | T*, U* |
| W4 | P2 | D | `scripts/smoke.ps1` install/launch/single-instance/deeplink/uninstall | S | P1 |
| W4 | L1 | C | Delete `legacy-electron/` | S | MVP sign-off |

## MVP acceptance (user, against our server fork)
1. **Install:** NSIS per-user install creates a Start-menu entry with the icon; uninstall is clean.
2. **First run:** a v4 config is imported, otherwise the welcome screen shows.
3. **Server management:** add/edit/remove validation messages are correct, there is a SiteURL warning, and changes persist.
4. **Tabs:** two tabs switch by click, Ctrl+1/2 and Ctrl+Tab, and each keeps its state.
5. **Desktop detection:** the webapp shows the history buttons, About says Desktop 6.5.0, Sessions
   says "Desktop App", and there is no unsupported page.
6. **Notifications:** a mention toast click opens the channel; overlay/tray show the mention or a
   dot and clear on read.
7. **Tray:** close hides to tray, tray restore and quit work, a second launch focuses the window.
8. **Deep links:** `stickypigeon://` works while running and when the app is closed.
9. **SSO:** round-trips through the browser (needs X1).
10. **Links:** external links open in the browser, internal ones in-app.
11. **Downloads:** files land in Downloads with `(1)` on clashes, plus a toast and the dropdown actions.
12. **Zoom:** applies per server.
13. **Spellcheck:** underlines misspellings.
14. **Theme:** OS light/dark switches the chrome and `getDarkMode`.
15. **Errors:** a down server shows the error view, and Retry works.
16. **Window state:** size and position are restored.
17. **Gate:** `bash gate.sh` is green.

## Backlog
**Tier 2:**
- Calls widget/popouts, screen-share picker.
- Certificates/client certs, basic auth/NTLM, pre-auth header, local-network block.
- GPO + MSI, update notifier, autostart, proxy.
- Idle/away, session attributes, notification sounds/Focus Assist.
- Download progress/cancel/history, context menu/spellcheck languages.
- Themed/frameless title bar, tab reorder, permission manager, devtools/clear cache, remaining settings.
- tauri-driver E2E, code signing.

**Tier 3:** MDM, diagnostics, Sentry/metrics, desktop UI i18n, macOS/Linux packaging, V0-V3 config import.

## ADR candidates (adopted as ADR-011 in the main repo)
- One window with several webviews.
- UA compat tokens `Mattermost/6.5.0 Electron/45.2.1`, with no `StickyPigeon` token and no server/webapp UA change.
- `stickypigeon://` only, plus the X1 webapp patch.
- `desktop_api` single command + per-server capability + Rust origin pinning.
- Tier-2 methods stubbed.
- Own config dir + one-time v4 import.
- Shared WebView2 data dir.
- Native title bar.
- winrt toasts with AUMID.
- Pre-built tray/overlay images.
- Shim keydown shortcuts.
- Navigation rules.
- NSIS only, unsigned.
- Toolchain pinned 1.95.0 + shared target dir.
- No Node in the new tree.
- No tauri-driver E2E in MVP.

## Disk
- Cargo registry 0.6–1 GB.
- Native debug target 2.5–3.5 GB.
- wasm target ~0.5 GB.
- Release + bundle +1.5–2 GB.
- Always use the shared target dir (separate ones per worktree would need ~14 GB).
- Run `cargo clean --release` after packaging.
