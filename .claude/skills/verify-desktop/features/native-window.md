# Native window appearance (vibrancy)

The macOS window material (`vibrancy` in lifecycle.ts, darwin branch) renders the frosted backdrop behind the sidebar rail. This file is both the verification recipe and the live debug runbook — the vibrancy is currently BROKEN (2026-11-16), fix applied but unverified.

## Status (2026-11-16)

- **Bug confirmed**: no blur ever reaches the screen. Evidence: with the whole renderer made transparent via injected CSS, the window renders FLAT WHITE (should show blurred desktop); sidebar pixels are identical across different backdrops; `10-window-glass-fixed.png` in `apps/desktop/artifacts/collections/`.
- **Root cause (probe-proven)**: Electron's default opaque `backgroundColor` fills the NSWindow layer — the NSVisualEffectView blurs the window's own white fill, never the desktop. Heavy material frosts ("menu") on top read as fully opaque.
- **Fix applied, PENDING VERIFICATION** (uncommitted, lifecycle.ts darwin block): `backgroundColor: "#00000000"` + material changed `"menu"` → `"under-window"`.
- **Escalation if still flat white**: add `transparent: true` to the darwin options (costs the native shadow), then investigate macOS 26 Glass vs Electron 42 support.

## Sub-features

- `win-vibrancy` the sidebar rail shows the frosted, blurred backdrop; tint follows the in-app theme (light/dark via nativeTheme).
- `win-theme-sync` flipping Light/Dark in Settings changes the material tint (html class `vibrancy`/`vibrancy dark` + nativeTheme).

## How to get to it (user POV)

- The vibrancy shows through the sidebar rail everywhere (any view).
- Settings → Appearance → Light/Dark flips the material tint.

## Driving it with CDP

Preconditions:

- App running with CDP :9222, hosted in **tmux** (`tmux new-session -d -s bookmark 'cd apps/desktop && REMOTE_DEBUGGING_PORT=9222 bun run dev'`) — the tty-less `bun run dev` that smoke spawns DIES when vite-plugin-electron restarts Electron on a main-process rebuild, and lifecycle.ts edits force exactly that restart.
- macOS permissions granted to the calling terminal: Screen Recording AND Accessibility (System Settings → Privacy & Security). First use pops TCC prompts — approve, then re-run.
- `bun scripts/window-shot.ts <out.png>` — captures the COMPOSITED window (material included). It locates the window via CGWindowList (Swift helper `window-discover.swift`), activates it (frontmost by pid — a `Page.bringToFront` alone does NOT un-throttle an occluded window), then `screencapture -l`.

**Glass test (decisive, works in any theme):**

- Flip Light + make the whole renderer transparent: drive.ts with `(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, cancelable: true })); await new Promise(r => setTimeout(r, 300)); [...document.querySelectorAll('button')].find(b => b.textContent === 'Light').click(); await new Promise(r => setTimeout(r, 300)); const s = document.createElement('style'); s.textContent = 'html, body { background: transparent !important; } main, main * { background: transparent !important; border-color: rgba(127,127,127,0.3) !important; }'; document.head.appendChild(s); return document.documentElement.className; })()` — working vibrancy = whole window becomes bright glass with the backdrop blurred; flat white = still broken.
- Capture + pixel-probe: `swift <tmp>/pix.swift light.png dark.png` sampling the sidebar patch (retina px ~(220,1100)) vs main panel (~(950,990)) across backdrops — identical pixels across backdrops = opaque = broken.
- Restore afterwards: remove the injected style (`document.getElementById(...)?.remove()` — or reload), flip theme back, trash test cards.

## Gotchas

- **Stale frames**: Electron throttles painting of occluded windows (`visibilityState: "hidden"`) — captures then return a MINUTES-old frame that passes every visual check wrongly. `Page.bringToFront` is NOT sufficient; the app must be activated (`set frontmost of (first process whose unix id is <pid>) to true`). window-shot does this; raw `screencapture` does not.
- **Wrong-window capture**: several Electron apps run at once (editors, T3 harness) and share the process name "Electron"; AppleScript `contains` matching is case-insensitive and once captured the editor window titled "bookmark / …". CGWindowList + exact name equality (the Swift helper) is the only safe match. System Events process/unix-id data also went stale once — do not trust it for bounds.
- CDP `Page.captureScreenshot` (drive.ts `--screenshot`) captures the renderer layer only — transparent regions come out flat; it can NEVER prove or disprove vibrancy.
- The 2026-11-14 "vibrancy verified" note was invalid: it compared captures that were both stale boot-time frames (the stale-frame trap above).
- Theme flips persist in the dev store (ui_prefs client document) — restore the theme you found after tests.
