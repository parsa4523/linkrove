# Design source of truth: Doop canvas

The Doop design canvas is the source of truth for this app's UI design. Canvas: `EC2CSitLTl` (https://doop.design/c/EC2CSitLTl).

Design happens there first; code follows the canvas. Design specifics (tokens, components, layout rules, per-frame details) live in the canvas itself — read them from Doop at implementation time rather than copying them into repo docs or code comments, where they go stale.

## Before any UI work

- Pull the relevant frame from the canvas first (Doop MCP: `get_canvas`, then `get_frame`) and implement what it shows.
- Implement only frames whose approval status is `ready_for_dev`; anything else is still being designed.
- When code and design disagree, Doop wins: fix the code to match the frame. If the design itself is wrong, change it in Doop first, get it approved, then re-implement.

## New design work happens in Doop

New screens, states, and layout ideas are designed in the canvas — not invented ad-hoc in code. Add or update the frame there, get it approved, then implement it.

## Component-first

Build every screen from Doop components — reuse before redraw. Different screens must match each other, and instances are what keep them matched: change the component main once and every frame follows.

- Before writing any frame markup, call `list_components`; anything on the list goes in via `<doop-use>`, never redrawn.
- A block used by two or more frames, or repeated within one, becomes a component (`create_component`) and every copy becomes an instance — including when adding to a canvas whose frames already repeat the block.
- Vary instances with props (text, icons, enum variants), not hand-copied markup.
- New code mirrors this: a block that exists as a Doop component maps to one React component in the app (record its file/export on the component with `code`), and UI work in code reuses that component rather than restyling per screen.

## Implementing from the canvas

When implementing an approved frame in code, reuse the React components the design's `<doop-use>` instances map to — don't re-layout a screen by hand when the canvas already expresses it as component instances.
