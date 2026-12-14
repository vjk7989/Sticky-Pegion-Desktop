# Sticky Pigeon port inventory (Mattermost Desktop 6.5.0-develop.1, Electron 45.2.1 -> Tauri 2)

Paths are relative to `G:\saas-run\desktop` unless prefixed `webapp/` or `server/` (under `G:\saas-run\mattermost`). LOC = approximate non-test TS/TSX/JS lines.

## 1. Process architecture

Main process = three source dirs (`src/main`, `src/app`, `src/common`), singleton modules talking via `ipcMain` and EventEmitters. All IPC channel names are constants in `src/common/communication.ts` (269 lines, ~230 channels).

### 1.1 Main process modules

| Area | LOC | Key files |
|---|---|---|
| `src/main/app/` bootstrap | 1,375 | `index.ts`; `initialize.ts` (531: single-instance lock, protocol registration, `mattermost-desktop://` handler, session web-request hooks, IPC registration); `intercom.ts`; `app.ts` (open-url, second-instance, window-all-closed); `config.ts`; `utils.ts` (cache clear, deeplink argv parsing); `windows.ts` |
| `src/main/` singletons | ~2,800 incl. subdirs | `downloadsManager.ts` (836), `updateNotifier.ts` (268), `secureStorage.ts` (256), `performanceMonitor.ts` (196), `themeManager.ts` (187), `UserActivityMonitor.ts`, `AutoLauncher.ts`, `i18nManager.ts`, `contextMenu.ts`, `CriticalErrorHandler.ts`, `sentryHandler.ts`, `ParseArgs.ts`, `developerMode.ts`, `AppVersionManager.ts`, `nonceManager.ts`, `constants.ts` (all data-file paths) |
| `src/main/security/` | 939 | `permissionsManager.ts` (340), `preAuthManager.ts` (219: basic-auth `login`, `select-client-certificate`, pre-auth secret), `certificateStore.ts`, `allowProtocolDialog.ts`, `localNetworkAccess.ts` (private-range block list) |
| `src/main/notifications/` | 558 | `index.ts` (Mention/Download/Upgrade notifications, DND, flashFrame), `dnd-windows.ts` (windows-focus-assist), `dnd-linux.ts`, macOS DND via `macos-notification-state` |
| `src/main/server/` | 211 | `serverInfo.ts` (GETs `/api/v4/system/ping`, `/config/client?format=old`, `/plugins/webapp`, `/license/client?format=old`, `/users/sessions/attributes/manifest`), `serverAPI.ts` |
| `src/main/sessionAttributes/` | 260 + collectors (Win 507, mac 292) | device-posture attributes sent to server (`GET_SESSION_ATTRIBUTES`) |
| `src/main/diagnostics/` | 212 + 12 steps | `step0..step11` (log level, internet, config, server connectivity, session data, windows, permissions, perf, log heuristics, crash reports, auth) |
| `src/main/e2e/` | 417 | test-only hooks |
| `src/app/` top level | 1,685 | `serverHub.ts` (564: add/edit/remove server flows, cert/login modals), `callsWidgetWindow.ts` (777), `navigationManager.ts` (234: deep links, history push), `popoutMenu.ts` |
| `src/app/mainWindow/` | 1,006 | `mainWindow.ts` (405), `serverDropdownView.ts`, `downloadsDropdownView.ts`, `downloadsDropdownMenuView.ts`, `modals/{modalManager,modalView,messageModal}.ts` (overlay WebContentsViews hosting internal UIs) |
| `src/app/views/` | 1,760 | `MattermostWebContentsView.ts` (561: one view per tab, load/retry/error/incompatible states), `webContentsManager.ts`, `webContentEvents.ts` (363: navigation guards, window.open, popups), `loadingScreen.ts`, `urlView.ts`, `pluginsPopUps.ts` |
| `src/app/windows/` | 701 | `baseWindow.ts` (frameless + titleBarOverlay, bounds), `popoutManager.ts` (462) |
| `src/app/menus/`, `src/app/system/` | 124 + 143 + tray 171 | `appMenu/{file,edit,view,history,window,help}.ts`, `tray.ts`, `system/tray/tray.ts`, `system/badge.ts` |
| `src/common/` | 1,114 top + config 900 + servers 438 + views 343 + utils 581 | `config/`, `servers/serverManager.ts` (387), `views/viewManager.ts` (259), `Validator.ts` (451, Joi), `JsonFileManager.ts`, `appState.ts` (unread/mention aggregation), `log.ts` (electron-log) |
| `src/types/`, `api-types/` | 741, `api-types/index.ts` | shared types; `@mattermost/desktop-api` 6.3.0-3 |

### 1.2 Preload scripts (`src/app/preload/`, 587 LOC) and IPC

**A. `externalAPI.ts` (258) -> `window.desktopAPI`** (`contextBridge.exposeInMainWorld`), injected into: every server view (`src/app/views/MattermostWebContentsView.ts:73`), calls widget window + its popout (`src/app/callsWidgetWindow.ts:231,408`). Type `DesktopAPI` in `api-types/index.ts`. Also in this preload: `testHelper.getViewInfoForTest` (NODE_ENV=test); `METRICS_REQUEST` -> `METRICS_RECEIVE` (renderer CPU + resident memory); `focusin`/`focus` -> `TOGGLE_SECURE_INPUT` (macOS secure input on password fields); `exit-fullscreen` handler (exits fullscreen for embedded iframes); 6h `webFrame.clearCache()`; non-configurable `window.close` override -> `closeWindow()`; `getThemeValues()` on `reactAppInitialized` reads 24 CSS vars (`--sidebar-bg` ... `--code-theme`) and sends `UPDATE_SERVER_THEME`.

Method -> channel (invoke = request/response, send = fire-and-forget, on = main->web push):
- Init: `isDev` invoke `GET_IS_DEV_MODE`; `getAppInfo` invoke `GET_APP_INFO`; `reactAppInitialized` send `REACT_APP_INITIALIZED`.
- Session: `setSessionExpired` `SESSION_EXPIRED`; `onUserActivityUpdate` on `USER_ACTIVITY_UPDATE`; `onLogin`/`onLogout` send `TAB_LOGIN_CHANGED`(true/false); `invalidateSessionAttributeManifest` `SESSION_ATTRIBUTES_MANIFEST_INVALIDATED`; `resendSessionAttributes` `SESSION_ATTRIBUTES_RESEND_REQUESTED`; `updateSessionAttribute` `SESSION_ATTRIBUTES_FIELD_UPDATED`.
- Notifications: `sendNotification` invoke `NOTIFY_MENTION`; `onNotificationClicked` on `NOTIFICATION_CLICKED`; `setUnreadsAndMentions` send `UNREADS_AND_MENTIONS`.
- Navigation: `requestBrowserHistoryStatus` invoke `REQUEST_BROWSER_HISTORY_STATUS`; `onBrowserHistoryStatusUpdated` on `BROWSER_HISTORY_STATUS_UPDATED`; `onBrowserHistoryPush` on / `sendBrowserHistoryPush` send `BROWSER_HISTORY_PUSH`.
- Theme: `updateTheme` send `UPDATE_THEME`; `getDarkMode` invoke `GET_DARK_MODE`; `onDarkModeChanged` on `DARK_MODE_CHANGE`.
- Calls: `joinCall` invoke `CALLS_JOIN_CALL`; `leaveCall` `CALLS_LEAVE_CALL`; `callsWidgetConnected` `CALLS_JOINED_CALL`; `resizeCallsWidget` `CALLS_WIDGET_RESIZE`; `sendCallsError`/`onCallsError` `CALLS_ERROR`; `getDesktopSources` invoke `GET_DESKTOP_SOURCES`; `openScreenShareModal`/`onOpenScreenShareModal` `DESKTOP_SOURCES_MODAL_REQUEST`; `shareScreen`/`onScreenShared` `CALLS_WIDGET_SHARE_SCREEN`; `sendJoinCallRequest`/`onJoinCallRequest` `CALLS_JOIN_REQUEST`; `openLinkFromCalls` `CALLS_LINK_CLICK`; `focusPopout` `CALLS_POPOUT_FOCUS`; `openThreadForCalls`/`onOpenThreadForCalls` `CALLS_WIDGET_OPEN_THREAD`; `openStopRecordingModal`/`on...` `CALLS_WIDGET_OPEN_STOP_RECORDING_MODAL`; `openCallsUserSettings`/`on...` `CALLS_WIDGET_OPEN_USER_SETTINGS`.
- Metrics: `onSendMetrics` on `METRICS_SEND`. Utility: `unregister(channel)` (removeAllListeners), `closeWindow` `WINDOW_CLOSE`.
- Popouts: `canPopout` invoke `CAN_POPOUT`; `openPopout` invoke `OPEN_POPOUT`; `canUsePopoutOption` invoke `CAN_USE_POPOUT_OPTION`; `sendToParent` `SEND_TO_PARENT`; `onMessageFromParent` `MESSAGE_FROM_PARENT`; `sendToPopout` `SEND_TO_POPOUT`; `onMessageFromPopout` `MESSAGE_FROM_POPOUT`; `onPopoutClosed` `POPOUT_CLOSED`; `updatePopoutTitleTemplate` `UPDATE_POPOUT_TITLE_TEMPLATE`.

**B. `internalAPI.js` (329) -> `window.desktop` + `window.process.{platform, env.user, env.username}`**, for trusted internal UIs only (never remote origins): main window chrome, server/downloads dropdowns, url view, loading screen, all modals, tray menu (`src/app/menus/tray.ts:42`), popout shell. Loaded at `serverHub.ts:106,152,191`, `baseWindow.ts:56`, `mainWindow/serverDropdownView.ts:88`, `downloadsDropdownView.ts:61`, `downloadsDropdownMenuView.ts:72`, `modals/messageModal.ts:38`, `views/loadingScreen.ts:34`, `views/urlView.ts:26`, `main/app/intercom.ts:97,198`, `main/security/preAuthManager.ts:23`. ~120 methods; the Leptos port replaces it with Tauri commands/events, so the surface is free to change. Groups:
- app: `quit`, `getVersion`, `getNonce`, `getSecret`, `clearCacheAndReload`, `isDeveloperModeEnabled`, `getIsMacAppStore`.
- window: `doubleClickOnWindow`, `exitFullScreen`, `getFullScreenStatus`, `onMaximizeChange`, `onEnterFullScreen/onLeaveFullScreen`, `openAppMenu`, `onAppMenuWillClose`, `onFocusThreeDotMenu`.
- servers/tabs: `getOrderedServers`, `getOrderedTabsForServer`, `getCurrentServer`, `getLastActive`, `getActiveTabForServer`, `switchTab`, `closeTab`, `createNewTab`, `createNewWindow`, `updateServerOrder`, `updateTabOrder`, `addServer`, `editServer`, `removeServer`, `validateServerURL`, `showEditServerModal`, `showRemoveServerModal`, `getUniqueServersWithPermissions`, `getIsViewLimitReached`, `openServersDropdown/closeServersDropdown`, `openPopoutMenu`; events `onServerAdded/Removed/UrlChanged/NameChanged/Switched/LoggedInChanged`, `onTabAdded/Removed/OrderUpdated`, `onUpdateTabTitle`, `onUpdatePopoutTitle`, `onSetActiveView`, `onViewLimitUpdated`, `onUpdateServerDropdown`.
- config: `getConfiguration`, `getLocalConfiguration`, `updateConfiguration`, `onReloadConfiguration`, `getAvailableLanguages`, `getLanguageInformation`, `getAvailableSpellCheckerLanguages`, `getDownloadLocation`, `getSessionAttributes`.
- theme: `getTheme`, `onThemeChange`, `onResetTheme`, `getDarkMode`, `onDarkModeChange`.
- load state: `onLoadRetry/Success/Failed/IncompatibleServer`, `loadingScreen`, `loadingScreenAnimationFinished`, `onToggleLoadingScreenVisibility`.
- mentions/sound: `onUpdateMentions`, `onUpdateMentionsForServer`, `onPlaySound`.
- downloads: `requestHasDownloads`, open/close dropdown and menu, `onUpdateDownloadsDropdown`, badge show/hide events.
- updates/links: `checkForUpdates`, `skipVersion`, `downloadUpdateManually`, `openUpdateGuide`, `openWindowsStore`, `openMacAppStore`, `openLinuxGitHubRelease`, `openChangelogLink`, `openServerUpgradeLink`, `openServerExternally`.
- OS prefs: `openNotificationPreferences`, `openWindowsCameraPreferences`, `openWindowsMicrophonePreferences`, `getMediaAccessStatus`.
- modals: `modals.*`, `cancelModal`, `finishModal`, `getModalInfo`, `isModalUncloseable`, `onModalOpen/Close`, `confirmProtocol`, `pingDomain`, `updateURLViewWidth`, `onSetURLForURLView`.

**Other IPC/protocol surfaces**
- Custom scheme `mattermost-desktop://renderer/*.html` serves bundled renderer pages with CSP nonce (`nonceManager.ts`; `initialize.ts:244-360`). Tauri: bundled frontend or `register_uri_scheme_protocol`.
- Separate `server-validation` session partition used to probe candidate server URLs (`serverHub.ts:477-480`, `initialize.ts:379`).
- Env/args: `MM_DESKTOP_DEVELOPER_MODE`, `MM_DEBUG_SETTINGS`, `MM_DEBUG_MODALS`, `MM_DEBUG_CALLS_WIDGET`; CLI `--dataDir/-d`, `--disableDevMode/-p`, `--version/-v`, `--fullscreen/-f` (`src/main/ParseArgs.ts`); args after a deep link are stripped.

### 1.3 Renderer apps (`src/renderer/`, ~2,300 LOC TSX + SCSS; React 17, react-intl, react-beautiful-dnd, react-select)
16 webpack entries (`webpack.config.renderer.js:14-30`); each is a window or overlay view:

| Entry | Source | Shows |
|---|---|---|
| `index` | `src/renderer/index.tsx`, `components/MainPage.tsx` (545), `TopBar`, `TabBar` (drag reorder), `ServerDropdownButton`, `ErrorView`/`ConnectionErrorView`/`IncompatibleErrorView`, `DeveloperModeIndicator`, `ConfigureServer` | Main window chrome: custom frameless title bar, server dropdown, tab bar, back/forward, downloads button, window controls, error views |
| `settings` | `modals/settings/settings.tsx`, `components/SettingsModal/definition.tsx` (572) | Settings: autoCheckForUpdates, downloadLocation, autostart, hideOnStart, showTrayIcon, trayIconTheme, themeSyncing, minimizeToTray, startInFullscreen, useNativeTitleBar, viewLimit, showUnreadBadge, notifications, appLanguage, useSpellChecker, servers, logLevel, enableMetrics, enableSentry, enableSessionAttributes, enableHardwareAcceleration |
| `dropdown` | `dropdown.tsx` | Servers dropdown overlay |
| `downloadsDropdown`, `downloadsDropdownMenu` | `downloadsDropdown.tsx`, `downloadsDropdownMenu.tsx` | Downloads list overlay and per-item menu (open, show in folder, cancel, clear) |
| `urlView` | `modals/urlView` | Hover-link status bar |
| `newServer`, `editServer`, `removeServer` | `modals/*`, `NewServerModal`, `RemoveServerModal.tsx` | Server CRUD with URL validation + Site URL mismatch warnings |
| `loginModal` | `modals/login` | Basic/NTLM credential prompt |
| `certificateModal` | `modals/certificate` | Client-certificate picker / untrusted-cert accept |
| `preAuthHeaderModal` | `modals/preAuthHeader` | Pre-auth secret prompt |
| `message` | `modals/message`, `DestructiveConfirmModal` | Generic message/confirm (protocol allow, destructive) |
| `loadingScreen` | `modals/loadingScreen`, `LoadingAnimation` | Loading overlay |
| `welcomeScreen` | `modals/welcomeScreen`, `Carousel` | First-run welcome and first server |
| `popout` | `popout.tsx` | Popout window shell (channel/thread popouts, calls popout) |
| shared | `intl_provider.tsx`, `notificationSounds.ts` (7 mp3 in `src/assets/sounds`), `modals/darkMode.ts`, `hooks/` | |

Overlay WebContentsViews map to Tauri multi-webview, or simpler: render dropdowns inside the Leptos UI webview and size the server webviews around it.

## 2. Feature table

Tauri notes below are my assessment, not verified against a built prototype. "Spike" = prototype before committing.

| Feature | Where | Electron APIs | Tauri 2 equivalent / notes |
|---|---|---|---|
| Multi-server tabs (1 view per server, extra tabs/popouts, `viewLimit` default 15) | `src/common/views/viewManager.ts`, `servers/serverManager.ts`, `src/app/views/MattermostWebContentsView.ts`, `webContentsManager.ts`, `src/app/tabs/tabManager.ts`; `ViewType.TAB`/`WINDOW` | `WebContentsView`, `BaseWindow`, `addChildView`, `setBounds` | Tauri multi-webview (`Window::add_child`, cargo feature `unstable`). Hidden webviews must stay loaded (background unread/notifications). Bounds managed manually. Per-server persistent storage differs per OS (WebView2 data dir, WKWebView data store id, WebKitGTK context). Spike |
| Server add/edit/remove/order | `src/app/serverHub.ts`, `common/servers/serverManager.ts`, `src/main/server/serverInfo.ts`, renderer modals | `ipcMain`, `net`, partition `server-validation` | Rust `reqwest` probes (`ping`, `config/client`, `license/client`, `plugins/webapp`). Result codes: `src/common/utils/constants.ts:55-63` (URL_EXISTS, NOT_MATTERMOST, URL_NOT_MATCHED, URL_UPDATED, PREAUTH_REQUIRED, BASICAUTH_REQUIRED, CLIENTCERT_REQUIRED, MAGIC_LINK) |
| Config file format/location | `src/common/config/index.ts`, `defaultPreferences.ts`, `src/types/config.ts`, `src/main/constants.ts` | `app.getPath('userData')` | `config.json` version 4 under userData: Win `%APPDATA%\Mattermost`, Linux `~/.config/Mattermost`, mac `~/Library/Application Support/Mattermost` (`src/common/config/AGENTS.md`). Merge order default < local < build < registry (GPO) < MDM. Schema in 2.1. `serde` + `app_config_dir` |
| Config migrations | `upgradePreferences.ts` (V0..V4), `migrationPreferences.ts` (`migration-info.json` flags `updateTrayIconWin32`, `enableMetrics`; permissions `screenShare` -> `display-capture`) | fs | Port V3->V4 (and V0-V2 only to import legacy installs); one-time import from the Mattermost data dir is optional |
| Other persisted files | `src/main/constants.ts:18-30` | fs, `safeStorage` | `allowedProtocols.json`, `app-state.json`, `certificate.json`, `trustedOrigins.json`, `bounds-info.json`, `migration-info.json`, `downloads.json`, `permissions.json`, `developerMode.json`, secure storage (pre-auth/basic-auth secrets, `secureStorage.ts`). Secrets -> `keyring` crate |
| Notifications (mention), sound, flash/bounce, DND | `src/main/notifications/*`, `src/renderer/notificationSounds.ts` | `Notification`, `flashFrame`, `app.dock.bounce`, `macos-notification-state`, `windows-focus-assist` | `tauri-plugin-notification` lacks click callbacks on Windows/Linux desktop; for click -> navigate to channel expect `notify-rust` / WinRT toast / `mac-notification-sys` directly. DND: `windows` crate (`SHQueryUserNotificationState`), macOS Focus via objc2, Linux dbus. `Window::request_user_attention` for flash/bounce. Play custom sounds in Rust (`rodio`) since the OS `silent` flag is used |
| Unread/mention badge | `src/app/system/badge.ts`, `src/common/appState.ts` | `app.setBadgeCount`, `app.dock.setBadge`, `setOverlayIcon` (Windows draws count to image) | `Window::set_badge_count` (mac/Linux), `Window::set_overlay_icon` (Windows, render PNG with `image`/`tiny-skia`); aggregate per server in Rust |
| Tray icon | `src/app/system/tray/tray.ts`, `src/app/menus/tray.ts`, `src/assets/linux/top_bar_*`, `resources/windows/tray*.svg` | `Tray`, `nativeImage`, `Menu` | Tauri `tray-icon` feature. States normal/unread/mention/expired, themes use_system/light/dark, click toggles window, right-click menu, tooltip. Windows theme from registry `AppsUseLightTheme` (`policyConfigLoader.ts:getAppsUseLightTheme`) |
| Deep links `mattermost://` (+ `mattermost-dev://` dev) | `src/main/app/app.ts:74-82`, `src/main/app/utils.ts` (`getDeeplinkingURL`, `openDeepLink`), `src/app/navigationManager.ts` (queues link until view loaded), `electron-builder.ts` `protocols` | `setAsDefaultProtocolClient`, `open-url`, `second-instance` argv | `tauri-plugin-deep-link` (+ single-instance `deep-link` feature so Windows/Linux argv is forwarded). Linux dev needs `register_all()` |
| Single instance | `src/main/app/initialize.ts:225`, `app.ts` | `requestSingleInstanceLock`, `second-instance` | `tauri-plugin-single-instance` |
| Update check | `src/main/updateNotifier.ts` (268) | `net.fetch`, `Notification`, `shell.openExternal` (NOT `autoUpdater`) | The app does not self-update. It fetches a version text file (`<updateNotificationURL>/<channel>.txt`), compares, notifies after 24h cadence, hourly check, lets user skip a version, then opens installer URL (win msi / mac dmg) or store/docs link (MAS, Windows Store, Linux). Minimal port = same. Optional: `tauri-plugin-updater` (needs signing key + manifest feed) |
| Downloads manager | `src/main/downloadsManager.ts` (836), renderer `DownloadsDropdown*` | `will-download`, `DownloadItem`, `dialog.showSaveDialog`, `shell.openPath/showItemInFolder`, `webRequest.onHeadersReceived` (size), MAS security-scoped bookmarks | wry `on_download` gives start/finish only (no progress, no cancel). Options: poll file size, or fetch via Rust `reqwest` with the webview cookies. Needs filename dedupe, ask-location, history (`downloads.json`), notification, open/show-in-folder (`tauri-plugin-opener`/`-shell`). High risk |
| Spellchecker | `src/main/app/utils.ts:42`, `contextMenu.ts`, `SpellCheckerSetting.tsx`, `spellCheckerURL` | `session.setSpellCheckerLanguages`, `availableSpellCheckerLanguages`, `electron-context-menu` | Each OS webview has native spellcheck; per-language selection and suggestions in the context menu need platform code (`with_webview`). Unverified; spike |
| Certificate trust | `src/main/security/certificateStore.ts`, `app.on('certificate-error')` `initialize.ts:194`, `modals/certificate` | `certificate-error` | No wry callback. WebView2 `ServerCertificateErrorDetected` via `with_webview`; others platform glue. Pre-validate on server add with rustls custom verifier and store per-origin decision. Spike |
| Client certificates | `preAuthManager.ts` `handleClientCert` | `select-client-certificate` | WebView2 `ClientCertificateRequested`; WKWebView/WebKitGTK need delegate/signal glue. Spike |
| Basic auth / NTLM | `preAuthManager.ts` `handleBasicAuth`, `modals/login`, `allowNTLMCredentialsForDomains` (`initialize.ts:288`, `serverHub.ts:546`) | `app.on('login')` | WebView2 `BasicAuthenticationRequested`; NTLM/Negotiate via WebView2 browser args (`--auth-server-allowlist`) through `additional_browser_args`. Spike |
| Pre-auth secret header | `preAuthManager.ts:55-75` (`X-Mattermost-Preauth-Secret`, reacts to response header `x-reject-reason: pre-auth`), `initialize.ts:379-398` | `webRequest.onBeforeSendHeaders`/`onHeadersReceived` | No request interception in wry. WebView2 `WebResourceRequested` (Windows only); macOS/Linux weak. Fallback: local Rust proxy. Spike |
| Permissions | `src/main/security/permissionsManager.ts` (340), `permissions.json`, `src/types/permissions.ts`; `OPEN_WINDOWS_CAMERA/MICROPHONE_PREFERENCES`, `GET_MEDIA_ACCESS_STATUS` | `setPermissionRequestHandler`, `systemPreferences.getMediaAccessStatus/askForMediaAccess` | Handled: `media, geolocation, notifications, fullscreen, openExternal, clipboard-sanitized-write, display-capture` (`permissionsManager.ts:45-51`). Per-origin persisted allow/deny (`alwaysDeny`), trusted embedded-media origin pairs. WebView2 `PermissionRequested`, WKUIDelegate, WebKitGTK `permission-request` via `with_webview`; mac entitlements + Info.plist usage strings (`resources/mac/entitlements*.plist`) |
| Screen-share source picker | `GET_DESKTOP_SOURCES`, `DESKTOP_SOURCES_MODAL_REQUEST`, `CALLS_WIDGET_SHARE_SCREEN` (picker UI is rendered by the Calls plugin; desktop returns `{id,name,thumbnailURL}`) | `desktopCapturer.getSources` | No equivalent. `xcap`/`scrap` crates for enumeration + thumbnails; routing a chosen id into `getDisplayMedia` is not supported by WebView2 without flags. Linux needs PipeWire portal. Highest risk for Calls |
| Context menus | `src/main/contextMenu.ts` | `electron-context-menu` | cut/copy/paste, spelling, open/copy link, save image. WebView2 `ContextMenuRequested`, or JS `contextmenu` handler -> Rust `tauri::menu` popup |
| Menus and keyboard shortcuts | `src/app/menus/appMenu/*`, `menus/index.ts` (rebuilt on `UPDATE_SHORTCUT_MENU`) | `Menu`, accelerators | Verified accelerators: `CmdOrCtrl+,` settings, `+N` new window, `+T` new tab, `+W` / `+Shift+W` close tab/window (context dependent), `+Q`, Edit group (`Z, Shift+Z, X, C, V, Shift+V, A`), history back/forward `Cmd+[`/`Cmd+]` (mac) or `Alt+Left`/`Alt+Right`, `CmdOrCtrl+F` (view.ts:108), `F12` devtools, zoom roles. Tab-cycling shortcuts live in `window.ts`/`view.ts` (not enumerated here). `tauri::menu::MenuBuilder`; keys swallowed by remote pages need `initialization_script` forwarding |
| Zoom | `src/app/menus/appMenu/view.ts:142-161` | menu roles resetZoom/zoomIn/zoomOut | `Webview::set_zoom`; not persisted today |
| Dark mode / theme sync | `src/main/themeManager.ts`, `src/renderer/modals/darkMode.ts`, `themeSyncing`, `darkMode` | `nativeTheme` | `Window::theme()` + `WindowEvent::ThemeChanged`; server theme (24 CSS vars) recolours the title bar |
| Autostart | `src/main/AutoLauncher.ts`, settings `autostart` (default true), `hideOnStart` | `auto-launch` pkg | `tauri-plugin-autostart` with a `--hidden` arg |
| GPO / MDM | `src/common/config/policyConfigLoader.ts`, `resources/windows/gpo/mattermost.admx`, `resources/windows/gpo/en-US`, `resources/mac/mdm/*` | `registry-js`, `cf-prefs` | Windows `HKLM`/`HKCU` `SOFTWARE\Policies\Mattermost`: `DefaultServerList`, `EnableServerManagement`, `EnableAutoUpdater`, `TrustedEmbeddedMediaOrigins` -> `winreg` crate. macOS CFPreferences same keys -> `core-foundation`. Policy overrides user config. Rename hive + ADMX |
| Proxy | no app code; Chromium system proxy | | WebView2/WKWebView/WebKitGTK use system proxy; Rust `reqwest` calls need system-proxy support. Optional `--proxy-server` via `additional_browser_args` |
| Logging | `src/common/log.ts` (`electron-log`, 10 MB file rotation, runtime level `logLevel`) | `electron-log` | `tauri-plugin-log` or `tracing` + `tracing-appender` |
| Desktop UI i18n | `src/main/i18nManager.ts`, `i18n/*.json` (35 locales, `i18n.ts`, `languages.ts`), `react-intl`, `npm run i18n-extract` (formatjs) | `app.getLocale` | ICU messages with `{vars}` and `<link>` rich text; use `fluent-templates` or `leptos_i18n` and keep message ids; `appLanguage` setting |
| Crash / diagnostics / telemetry | `CriticalErrorHandler.ts`, `sentryHandler.ts` (`__SENTRY_DSN__`), `src/main/diagnostics/*`, `performanceMonitor.ts` (pauses on suspend/lock), `enableMetrics` | `@sentry/electron`, `powerMonitor` | `sentry` crate or drop; `sysinfo` for CPU/mem; metrics loop `METRICS_REQUEST/RECEIVE/SEND` feeds server Prometheus via `onSendMetrics`; power events need `windows`/objc2/logind |
| Calls widget / popouts | `src/app/callsWidgetWindow.ts` (777), `popoutManager.ts` (462), `popoutMenu.ts` | frameless always-on-top `BrowserWindow`, `setVisibleOnAllWorkspaces`, own UA, `setBounds` with zoom | Small always-on-top undecorated Tauri window loading `/plugins/com.mattermost.calls/standalone/widget.html` (`callsWidgetWindow.ts:202`, `CALLS_PLUGIN_ID` in `src/common/utils/constants.ts:31`) with `desktopAPI` injected and UA override. Popouts = child windows to a server path |
| User activity / idle | `src/main/UserActivityMonitor.ts` | `powerMonitor.getSystemIdleTime` | `user-idle` or per-OS APIs; emits `USER_ACTIVITY_UPDATE(active, idleTime, isSystemEvent)` |
| Session attributes | `src/main/sessionAttributes/*`, `webapp/channels/src/actions/websocket_actions.ts:393,440,1684`, `server/channels/app/session_attributes.go` | koffi, `registry-js` | Windows (507 LOC) and macOS (292 LOC) collectors; port with `windows`/`winreg`/objc2; deferrable (`enableSessionAttributes`) |
| Window state / chrome | `src/app/windows/baseWindow.ts`, `mainWindow.ts`, `src/main/utils.ts` (`getWindowBoundaries`), `bounds-info.json` | bounds, `screen`, `titleBarOverlay`, `trafficLightPosition {12,12}` | `tauri-plugin-window-state` or custom to keep multi-monitor adjust; frameless header with overlay controls; `useNativeTitleBar` option |
| Close/minimize to tray, fullscreen | `app.ts`, `mainWindow.ts`; config `minimizeToTray`, `alwaysMinimize`, `alwaysClose`, `startInFullscreen`; `MAIN_WINDOW_CLOSE_CONFIRM` | window events, dialog | `CloseRequested` + `prevent_close`, hide to tray, confirm dialog (`tauri-plugin-dialog`) |
| External links / navigation guards | `src/app/views/webContentEvents.ts`, `webContentEventsCommon.ts`, `main/security/allowProtocolDialog.ts` (allowed: mattermost, ftp, mailto, tel), `localNetworkAccess.ts`, `src/common/utils/url.ts` | `will-navigate`, `setWindowOpenHandler`, `shell.openExternal`, `webRequest.onBeforeRequest` | wry `on_navigation`, `on_new_window`, `tauri-plugin-opener`. Private-range request blocking needs request interception (same gap as pre-auth). SSO popups use own UA (`webContentEvents.ts:273`) |
| Secure input (macOS) | `externalAPI.ts` `TOGGLE_SECURE_INPUT` | | objc2 `EnableSecureEventInput` |
| Cache clear / reload | `CLEAR_CACHE_AND_RELOAD`, `src/main/app/utils.ts` | `session.clearCache/clearData` | `Webview::clear_all_browsing_data` |
| Developer mode | `src/main/developerMode.ts` (`developerMode.json`, env `MM_DESKTOP_DEVELOPER_MODE`) | | `open_devtools`, indicator in UI |
| Loading screen / URL hover bar | `src/app/views/loadingScreen.ts`, `urlView.ts` | child WebContentsView | Render in Leptos; hover URL via `initialization_script` -> event |

### 2.1 Config schema V4 (`src/types/config.ts:36-71`)
`version:4, servers[{name,url,order,isPredefined?}], showTrayIcon, trayIconTheme, minimizeToTray, notifications{flashWindow,bounceIcon,bounceIconType}, showUnreadBadge, useSpellChecker, enableHardwareAcceleration, autostart, hideOnStart, spellCheckerLocales[], darkMode, downloadLocation?, spellCheckerURL?, lastActiveServer?, startInFullscreen?, autoCheckForUpdates?, alwaysMinimize?, alwaysClose?, logLevel?, appLanguage?, enableMetrics?, enableSentry?, enableSessionAttributes?, viewLimit?, themeSyncing?, skippedVersions?, useNativeTitleBar?, trustedEmbeddedMediaOrigins?[{serverOrigin,embeddedOrigin}]`. Defaults in `defaultPreferences.ts` (autostart true, viewLimit 15, tray on, `minimizeToTray` true except Linux, logLevel info, enableMetrics/Sentry/SessionAttributes true). Build config (`buildConfig.ts`): `defaultServers`, `helpLink`, `academyLink`, `upgradeLink`, `enableServerManagement`, `enableUpdateNotifications`, `updateNotificationURL`, store URLs, `managedResources:['trusted']`, `allowedProtocols`, `trustedEmbeddedMediaOrigins`. Validation is Joi in `src/common/Validator.ts` (451).

## 3. Contract with the server webapp (must-keep compatibility layer)

### 3.1 Desktop detection by User-Agent (breaks the integration if missed)
- Webapp `isDesktopApp()` = `navigator.userAgent` contains BOTH `Mattermost` AND `Electron`: `webapp/platform/shared/src/utils/user_agent/index.ts:81-83`, duplicated at `webapp/channels/src/packages/mattermost-redux/src/utils/browser_info.ts:62-64`. Version is parsed with `/Mattermost\/(\d+\.\d+\.\d+)/` from `navigator.appVersion` (`user_agent/index.ts:101-105`, `browser_info.ts:66-70`).
- Desktop builds the UA in `composeUserAgent()` (`src/main/utils.ts:78-88`): Chromium UA with `Mattermost/<app version>` appended; applied at `MattermostWebContentsView.ts:204,389`, `webContentEvents.ts:276`, `callsWidgetWindow.ts:260,465`.
- Server also parses it: `server/channels/app/user_agent.go:118` (`desktopAppVersionPrefix = "Mattermost/"`), `:180-181` (contains `Electron`, or `Mattermost` without `Mattermost Mobile` => desktop app; sessions list shows "Desktop App", `webapp/channels/src/components/activity_log_modal/components/activity_log.tsx:83`), `server/channels/web/unsupported_desktop_app.go` and `ServiceSettings.MinimumDesktopAppVersion` (`server/public/model/config.go`).
- WebView2/WKWebView UAs contain neither token. The port must append both tokens (e.g. `Mattermost/<semver> Electron/<x>`) to stay compatible with stock servers, or patch the three places in the in-repo webapp/server (we own them) and accept incompatibility with third-party servers. Brand decision needed.

### 3.2 `window.desktopAPI` (everything the webapp may call)
Type: `DesktopAPI` in `api-types/index.ts`. Webapp wrapper: `webapp/channels/src/utils/desktop_api.ts` (376 lines, class `DesktopAppAPI`, singleton `DesktopApp`); it types `window.desktopAPI?: Partial<DesktopAPI>` and optional-chains every call, so missing methods are tolerated. All `on*` return an unsubscribe `() => void`; listeners receive plain args (no event object).

- `isDev(): Promise<boolean>`; `getAppInfo(): Promise<{name: string; version: string}>`; `reactAppInitialized(): void`
- `setSessionExpired(isExpired: boolean)`; `onUserActivityUpdate(l: (userIsActive: boolean, idleTime: number, isSystemEvent: boolean) => void)`; `onLogin()`; `onLogout()`; `invalidateSessionAttributeManifest()`; `resendSessionAttributes()`; `updateSessionAttribute(field: SessionAttributeField)` with `SessionAttributeField = {name, type, attrs: {enabled, ttl_seconds, grace_period_seconds, platforms: string[]}}`
- `sendNotification(title, body, channelId, teamId, url, silent: boolean, soundName: string): Promise<{status: string; reason?: string; data?: string}>`; `onNotificationClicked(l: (channelId, teamId, url) => void)`; `setUnreadsAndMentions(isUnread: boolean, mentionCount: number)`
- `requestBrowserHistoryStatus(): Promise<{canGoBack, canGoForward}>`; `onBrowserHistoryStatusUpdated(l: (canGoBack, canGoForward) => void)`; `onBrowserHistoryPush(l: (pathName) => void)`; `sendBrowserHistoryPush(path)`
- `updateTheme(theme: Theme)` (24 color strings + `isUsingSystemTheme: boolean`); `getDarkMode(): Promise<boolean>`; `onDarkModeChanged(l: (darkMode) => void)`
- Calls: `joinCall({callID, title, rootID, channelURL, pluginID?}): Promise<{callID, sessionID}>`; `leaveCall()`; `callsWidgetConnected(callID, sessionID)`; `resizeCallsWidget(width, height)`; `sendCallsError(err, callID?, errMsg?)`; `onCallsError`; `getDesktopSources({types: ('screen'|'window')[], thumbnailSize?: {height, width}, fetchWindowIcons?}): Promise<{id, name, thumbnailURL}[]>`; `openScreenShareModal()`; `onOpenScreenShareModal`; `shareScreen(sourceID, withAudio)`; `onScreenShared(l: (sourceID, withAudio) => void)`; `sendJoinCallRequest(callId)`; `onJoinCallRequest`; `openLinkFromCalls(url)`; `focusPopout()`; `openThreadForCalls(threadID)`; `onOpenThreadForCalls`; `openStopRecordingModal(channelID)`; `onOpenStopRecordingModal`; `openCallsUserSettings()`; `onOpenCallsUserSettings`
- `onSendMetrics(l: (metricsMap: Map<string, {cpu?, memory?}>) => void)`
- `unregister(channel)`; `closeWindow()`
- Popouts: `canPopout(): Promise<boolean>`; `openPopout(path, props: {titleTemplate?, isRHS?}): Promise<string>`; `canUsePopoutOption(optionName): Promise<boolean>`; `sendToParent(channel, ...args)`; `onMessageFromParent(l: (channel, ...args) => void)`; `sendToPopout(id, channel, ...args)`; `onMessageFromPopout(l: (id, channel, ...args) => void)`; `onPopoutClosed(l: (id) => void)`; `updatePopoutTitleTemplate(template)`

Port mechanism: a Tauri `initialization_script` that defines `window.desktopAPI` on every page load in every server webview, backed by `window.__TAURI_INTERNALS__.invoke` and event listeners. Remote origins need an ACL (`remote.urls` capability) or a single narrow command (`desktop_ipc(channel, args)`) that validates the calling webview/origin in Rust; capabilities are static while servers are user-configured, so origin validation in Rust is likely required. No `contextBridge` equivalent, so freeze the object and guard against page tampering.

### 3.3 Webapp call sites (under `webapp/channels/src`)
| Method (via `DesktopApp.*`) | File |
|---|---|
| `signalLogout` (`onLogout`) | `actions/global_actions.tsx:280` |
| `dispatchNotification` (`sendNotification`) | `actions/notification_actions.tsx:433`, `components/login/login.tsx` |
| `invalidateSessionAttributeManifest`, `resendSessionAttributes`, `updateSessionAttribute` | `actions/websocket_actions.ts:393,440,1684` |
| `isDev` | `components/desktop_auth_token.tsx:71` |
| `getBrowserHistoryStatus`, `onBrowserHistoryStatusUpdated` | `components/global_header/left_controls/history_buttons/history_buttons.tsx:47,57` |
| `onUserActivityUpdate`, `onNotificationClicked`, `signalLogin` | `components/logged_in/logged_in.tsx:92,93,119` |
| `reactAppInitialized` | `components/root/root.tsx`, `components/team_controller/team_controller.tsx` |
| `setSessionExpired` | `components/login/login.tsx` |
| `doBrowserHistoryPush`, `onBrowserHistoryPush` | `utils/browser_history.tsx` |
| `updateTheme` | `utils/utils.tsx` |
| `updateUnreadsAndMentions` (`setUnreadsAndMentions`) | `components/unreads_status_handler/unreads_status_handler.tsx` |
| `canPopout`, `setupDesktopPopout`, `onMessageFromParentWindow`, `sendToParentWindow` | `utils/popouts/popout_windows.ts` |
| `updatePopoutTitleTemplate` | `utils/popouts/use_popout_title.ts` |
| `onReceiveMetrics`, `getAppVersion`, `getPrereleaseVersion`, `isDev` | `utils/performance_telemetry/reporter.ts:71-136` |
| direct `window.desktopAPI`: `getAppInfo`, `getDarkMode`, `onDarkModeChanged`, `openPopout`, `canUsePopoutOption`, `onMessageFromPopout`, `onPopoutClosed`, `sendToPopoutWindow` | `utils/desktop_api.ts:44-291` |
| UA-only `isDesktopApp()` gates | `components/global_header/left_controls/left_controls.tsx:23`, `channel_popout/channel_popout.tsx:67`, `components/common/hooks/use_desktop_notification_permission.ts`, `components/announcement_bar/notification_permission_bar/index.tsx`, `components/initial_loading_screen/initial_loading_screen_class.ts:40`, `components/about_build_modal/about_build_modal.tsx:253`, `actions/notification_actions.tsx:169,430`, `components/desktop_auth_token.tsx` |

The Calls plugin (not in this repo) also uses `desktopAPI` (`joinCall`, `getDesktopSources`, `shareScreen`, ...), so all the Calls methods above are part of the contract even though no webapp file calls them.

### 3.4 Legacy postMessage fallback
`desktop_api.ts:245-275,301-375` falls back to `window.postMessage({type: 'dispatch-notification' | 'browser-history-push' ...})` and listens for `notification-clicked`, `history-button`, `user-activity-update`, etc. when `window.desktopAPI.<method>` is missing (very old desktop versions). The port can implement only the modern path; just do not define a partial `desktopAPI` whose methods silently drop calls.

### 3.5 Other server touchpoints
- REST used by desktop: `/api/v4/system/ping`, `/api/v4/config/client?format=old`, `/api/v4/license/client?format=old`, `/api/v4/plugins/webapp`, `/api/v4/users/sessions/attributes/manifest`; image proxy path `/api/v4/image` (`src/common/utils/url.ts:107`).
- Browser -> desktop auth hand-off: `webapp/channels/src/components/desktop_auth_token.tsx` (uses `isDev()` to prefix token `dev-`, then deep-links back to the app via the protocol).
- Theme: webapp CSS custom properties (`--sidebar-bg` etc.) read by `getThemeValues()` in `src/app/preload/externalAPI.ts`.

## 4. Branding touchpoints (Mattermost -> Sticky Pigeon)

| Item | Current value | Where |
|---|---|---|
| Package / product name | `mattermost-desktop` / `Mattermost` / description `Mattermost`; homepage `https://mattermost.com` | `package.json` |
| App ID | `Mattermost.Desktop` (electron-builder `appId`, Windows AppUserModelID `src/main/app/initialize.ts:334`); Linux `com.Mattermost.Desktop` (`appId`, `executableName`, `desktopName`, Flatpak) | `electron-builder.ts`, `package.json` |
| Protocols | `mattermost` (`MATTERMOST_PROTOCOL`, `src/common/constants.ts`), `mattermost-dev` (dev), internal `mattermost-desktop://`; `protocols[].name = 'Mattermost'`. Server-generated links use `mattermost://`, and `allowedProtocols` lists it | `src/main/app/initialize.ts:235-245`, `electron-builder.ts`, `buildConfig.ts` |
| User-Agent token | `Mattermost/<ver>` | 3.1 |
| Data dir | `Mattermost` (userData) | `src/common/config/AGENTS.md` table |
| GPO / MDM | `SOFTWARE\Policies\Mattermost`; `resources/windows/gpo/mattermost.admx`; `resources/mac/mdm/` | `policyConfigLoader.ts:14` |
| Icons | `src/assets/icon.ico`, `icon.icns`, `appicon_48.png`, `appicon_with_spacing_32.png`; `src/assets/linux/app_icon.png`; tray `src/assets/linux/top_bar_{light,dark}_{,mention_,unread_}16{,@2x}.png` and `resources/windows/tray{,_mention,_unread}.svg`; `src/assets/osx/DMG_BG.png`, `osx/menuIcons`; welcome images `src/renderer/components/Images/*.tsx` (incl. `Logo.tsx`); fonts `src/assets/fonts` (Metropolis, Open Sans); sounds `src/assets/sounds`. New brand sources exist in `G:\saas-run\mattermost\branding\source` (`app-icon.png`, `logo-wordmark-{dark,light}-bg.png`) |
| Installer | Win: zip + MSI x64/arm64, `msi.upgradeCode {8523DAF0-699D-4CC7-9A65-C5E696A9DE6D}` (must change), Azure signing profile `mattermost-desktop-app`, publisher `CN="Mattermost, Inc."`, GPO files copied to `gpo/`. mac: zip + DMG + MAS, hardened runtime, entitlements `resources/mac/entitlements.{mac,mas}*.plist`, usage strings for mic/camera/focus. Linux: deb (synopsis, deps libnotify4/libxtst6/libnss3), rpm, tar.gz, AppImage, Flatpak (base 25.08). Tauri bundles msi/nsis, dmg/app, deb/rpm/appimage; Flatpak and MAS need separate work | `electron-builder.ts` |
| Update / help URLs | `updateNotificationURL https://releases.mattermost.com/desktop`; `macAppStoreUpdateURL macappstore://apps.apple.com/us/app/mattermost-desktop/id1614666244`; `windowsStoreUpdateURL ms-windows-store://pdp/?productid=XP8BR8MH3LPKLT`; `linuxUpdateURL` docs.mattermost.com; `linuxGitHubReleaseURL https://github.com/mattermost/desktop/releases/tag`; `DEFAULT_HELP_LINK` (`src/common/constants.ts:52`), `DEFAULT_ACADEMY_LINK`, `DEFAULT_UPGRADE_LINK`; `src/dev-app-update.yml` (localhost generic provider) | `src/common/config/buildConfig.ts:31-43` |
| Telemetry | Sentry via build-time `__SENTRY_DSN__` (`src/main/sentryHandler.ts:26`), `enableSentry` default true; `enableMetrics` default true (metrics pushed into server webapp) | `webpack.config.base.js`, `defaultPreferences.ts` |
| i18n strings | `i18n/en.json` has 17 lines containing "ttermost" (e.g. line 123 certificate error, 303 Academy, 707/871 server URL help, 714/894 not-a-server warnings, 727/899 Site URL mismatch, 835/839 notification help, 1315 welcome tagline, 1346 `renderer.downloadsDropdown.Update.MattermostVersionX`). 35 locale files in `i18n/`. `src/` has 253 files mentioning "Mattermost" (mostly copyright headers) |
| Other | `LICENSE.txt`, `NOTICE.txt` (bundled; keep attribution), `fastlane/Fastfile`, `.github/workflows/*`, `.gitlab-ci.yml`, `scripts/release.sh`, `scripts/generate_release_*`, `CHANGELOG.md`, `AGENTS.md`, `README.md` |

## 5. Tests

- Unit: Jest (`npm run test:unit`, config in `package.json` `"jest"`, setup in `src/jest/`); 83 `*.test.{js,ts}` files next to sources (downloadsManager, serverManager, viewManager, Validator, config, permissionsManager, notifications, badge, menus, navigationManager, callsWidgetWindow, url utils, log, constants). Electron is mocked throughout.
- E2E: Playwright driving the Electron app, in `e2e/` (own `package.json`; `npm run e2e` = `NODE_ENV=test` build then `npm --prefix e2e test`); 107 spec files; 90s timeout; worker count per OS in `e2e/playwright.config.ts`; helpers in `e2e/helpers` (`electronApp.ts`, `deeplink.ts`, `downloads.ts`, `badge.ts`, `callsWidget.ts`, `ipcChannels.ts`, ...), `e2e/fixtures`, `e2e/modules`. Many specs need a live Mattermost server.
- Spec folders (`e2e/specs/`): calls, deep_linking, downloads, focus, focus_behavior, linux, login, macos_only, mattermost, menu_bar, multi_window, network_resilience, notification_trigger, permissions, policy, relative_url, right_click_menu_options, search_box, server_management, settings, startup, system, system_tray_icon, user_attributes, windows_and_linux_only, plus top-level `window_close`, `popup`, `settings`, `focus`, `linux_dark_mode`.
- Worth porting as acceptance tests (behaviour not tied to Electron): (1) config load/merge/upgrade V0-V4 + policy override (`Validator.test.js`, config tests, `specs/policy`); (2) server add/validate/edit/remove incl. Site URL mismatch and not-Mattermost (`serverHub`, `specs/server_management`); (3) permission decision matrix (`permissionsManager.test`); (4) unread/mention aggregation to tray state + badge text (`badge`, `appState`, `specs/system_tray_icon`); (5) deep link parsing/queueing (`ParseArgs`, `app/utils.test`, `navigationManager.test`, `specs/deep_linking`); (6) URL classification / navigation guards (`url.ts`, `specs/relative_url`); (7) notification suppression under DND/silent and click routing (`notifications/index.test.ts`); (8) downloads filename dedupe/location/history (`downloadsManager.test`); (9) update notifier compare/skip/cadence (`updateNotifier.test.ts`); (10) NEW: `desktopAPI` contract test asserting every method in 3.2 exists and round-trips in each server webview (derive from `api-types/index.ts`); (11) NEW: UA contains `Mattermost/` and `Electron` tokens.
- Tauri options: Rust unit tests for pure logic (config, URL, permissions, aggregation); `tauri-driver` WebDriver E2E on Windows and Linux only (no macOS driver), so the Playwright-Electron specs cannot be reused directly.

## 6. Biggest porting risks
1. No request/response interception on macOS/Linux webviews (pre-auth header, private-network blocking, download size headers).
2. Certificate-error, client-cert and basic-auth/NTLM callbacks require per-platform `with_webview` glue.
3. Screen sharing + `desktopCapturer` source list for Calls.
4. Download progress/cancel; notification click callbacks on Windows/Linux.
5. Multi-webview is behind `unstable`; per-server isolated storage differs per OS.
6. Injecting `window.desktopAPI` safely into remote pages (origin-pinned IPC).
7. UA tokens required by stock webapp and server (3.1).
