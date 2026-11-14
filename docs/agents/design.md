# Design source of truth: Doop canvas

The Doop design canvas is the source of truth for this app's UI design. Canvas: `EC2CSitLTl` (https://doop.design/c/EC2CSitLTl).

Design happens there first; code follows the canvas. Design specifics (tokens, components, layout rules, per-frame details) live in the canvas itself — read them from Doop at implementation time rather than copying them into repo docs or code comments, where they go stale.

## Before any UI work

- Pull the relevant frame from the canvas first (Doop MCP: `get_canvas`, then `get_frame`) and implement what it shows.
- Implement only frames whose approval status is `ready_for_dev`; anything else is still being designed.
- When code and design disagree, Doop wins: fix the code to match the frame. If the design itself is wrong, change it in Doop first, get it approved, then re-implement.

## New design work happens in Doop

New screens, states, and layout ideas are designed in the canvas — not invented ad-hoc in code. Add or update the frame there, get it approved, then implement it.
