# Native window appearance (vibrancy)

The macOS window material (`vibrancy` in lifecycle.ts, darwin branch) renders the frosted backdrop behind the transparent regions of the renderer (sidebar rail; whole window under the probe CSS). This file is both the verification recipe and the live debug runbook.

## Status (2026-11-16, evening) — FIXED and verified

- Window options in lifecycle.ts darwin block: `backgroundColor: "#00000000"` + `vibrancy: "under-window"` + `titleBarStyle: "hiddenInset"` + `titleBarOverlay: true`. No `transparent: true` (tested and NOT needed — alpha background alone works; keeping it off preserves the native shadow and avoids transparent-window caveats).
- **The 2026-11-16 daytime "BROKEN" verdict was wrong in two ways.**
  1. The evidence captures were taken **with DevTools open**. Electron limitation (docs, transparent-window limitations): **the window is not transparent while DevTools is open.** Dev mode auto-opened DevTools docked, so vibrancy could never render during dev — that was the actual bug the user saw. Fix: `openDevTools({ mode: "detach" })` (lifecycle.ts). Detached DevTools keeps transparency verified (white/black backdrop patches 252/234 with detached tools open vs 227/206 docked-closed runs; the absolute shift is the wider undocked window sampling different backdrop, the differential proves sampling either way).
  2. The capture instrument was wrong (see Capture truth below), so even a working effect read as "flat".
- Verified live on macOS 27.2.1 / Electron 42.11.18: material samples the real backdrop and blurs it; tint follows the in-app theme (light 252-vs-234 gray across white/black backdrop halves; dark 42-vs-48 at the same patches).

## Capture truth (instruments that lie vs the one that doesn't)

- CDP `Page.captureScreenshot` (drive.ts `--screenshot`) — renderer layer only. Useless for vibrancy.
- `screencapture -l <windowid>` (window-shot.ts) — captures the window's own surface; **behind-window materials flatten to a static fill**. Proven 2026-11-16: `-l` captures returned byte-identical sidebar pixels across a white vs black backdrop while full-screen captures of the same window state showed a live differential. Never judge vibrancy from `-l`.
- **`screencapture -x` (full screen) with the app frontmost is the only trustworthy instrument.** What the material samples (desktop, windows behind) is part of the full-screen composite. Sample patches with a small Swift+AppKit probe (`pixprobe.swift` pattern: NSBitmapImageRep.colorAt over an NxN patch, average RGB).

## Verification recipe (decisive, ~1 min)

1. Preconditions: dev app on CDP :9222 (tmux host — lifecycle edits restart Electron), Screen Recording + Accessibility TCC for the terminal.
2. DevTools must be closed (or detached — never docked) or the window is opaque no matter what. Docked is the historical trap.
3. Backdrop with a hard edge: `/tmp/bg-bw.png` (left half white, right half near-black, 1512x982) opened in Preview, window positioned {0,25,1512,957}, then re-frontmost the app by pid: `tell application "System Events" to set frontmost of (first process whose unix id is <pid>) to true`.
4. Make large renderer areas transparent (probe CSS via drive.ts, id it `glass-probe` so cleanup is one `remove()`): `html, body { background: transparent !important } main, main * { background: transparent !important }`. The real UI keeps the main panel opaque — the probe removes it so the whole surface is testable.
5. `screencapture -x`, then sample the same row over both halves (e.g. retina coords (950,1057) over white, (2200,1057) over black). Live vibrancy = clearly different values; broken = identical.
6. Theme sync: Settings → Dark (drive: ⌘, then click the `Dark` button) — patches drop to dark-material values (~42); flip back to System afterwards (OS dark mode renders `vibrancy dark`).
7. Cleanup: `document.getElementById('glass-probe')?.remove()`, quit Preview.

## Gotchas

- **Stale frames**: Electron throttles painting of occluded windows; captures then return MINUTES-old frames that pass every visual check wrongly. Activate by pid (System Events frontmost) before any capture; `Page.bringToFront` is NOT sufficient.
- **Wrong-window capture**: several Electron apps share the process name "Electron". CGWindowList + exact title equality (window-discover.swift) for `-l` captures; pid-based frontmost for region captures.
- **Coordinate spaces**: window-local retina (from `-l` captures, 2x scale) vs full-screen retina (3024x1964 on this machine) are easy to confuse — sample patches only after locating the window visually in the full-screen capture.
- Docked DevTools makes the whole window opaque — any vibrancy evidence gathered with docked tools open is invalid.
- Theme flips persist in the dev store (ui_prefs client document) — restore the theme you found after tests.
- macOS 26+ note: legacy `NSVisualEffectView` materials render the old-style frost, NOT the new Liquid Glass look (Apple: NSVisualEffectView "prevents the glass material from showing through"; Electron's `setGlassEffect` PR #50415 was closed unmerged as of Sep 2026). The under-window frost reads as "slight transparency with blur" over dark backdrops — that is the material's real character, not a bug. A glassier look would need NSGlassEffectView (community: `@zakim24/electron-liquid-glass`, private APIs) or a future Electron.
