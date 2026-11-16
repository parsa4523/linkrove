// Window discovery for window-shot.ts: finds the Bookmark app window via
// CGWindowListCopyWindowInfo and prints {"num": <CGWindowNumber>} as JSON.
// Runs before every capture (compile ~2s) — no caching.
//
// Why not System Events / AppleScript: other Electron apps (editors, dev
// harnesses) share the process name "Electron", and System Events' process
// matching returned stale owners in practice (it claimed our app's pid owned
// a VS Code window). CGWindowList names are authoritative and require
// screen-recording permission, which window-shot already needs.
//
//   swift scripts/window-discover.swift

import CoreGraphics
import Foundation

let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID)
    as? [[String: Any]] ?? []

let owners = ["Electron", "Bookmark"]
let candidates = list.filter { window in
    guard
        let owner = window["kCGWindowOwnerName"] as? String,
        let name = window["kCGWindowName"] as? String,
        owners.contains(owner),
        name == "Bookmark",
        let layer = window["kCGWindowLayer"] as? Int,
        layer == 0
    else {
        return false
    }
    return true
}

let hit = candidates.first { ($0["kCGWindowOnScreen"] as? Int) == 1 }
    ?? candidates.first

if let hit, let num = hit["kCGWindowNumber"] as? Int {
    let pid = hit["kCGWindowOwnerPID"] as? Int ?? 0
    let json = ["num": Double(num), "pid": Double(pid)]
    if let data = try? JSONSerialization.data(withJSONObject: json),
        let text = String(data: data, encoding: .utf8)
    {
        print(text)
        exit(0)
    }
}

let seen = list
    .filter { window in
        guard let owner = window["kCGWindowOwnerName"] as? String else {
            return false
        }
        return owners.contains(owner)
    }
    .map { window in
        let owner = window["kCGWindowOwnerName"] as? String ?? "?"
        let name = window["kCGWindowName"] as? String ?? "<untitled>"
        return "[\(owner)] \(name)"
    }
    .joined(separator: " ;; ")
fputs("no Bookmark window. Windows seen: \(seen)\n", stderr)
exit(1)
