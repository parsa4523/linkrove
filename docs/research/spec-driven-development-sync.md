# Research: Do Spec Kit or OpenSpec give a standing spec↔code sync?

**Question.** Do GitHub Spec Kit and OpenSpec provide a standing "sync" ability — checking/enforcing that implemented code obeys canonical spec markdown files — and should the Bookmark repo build a custom skill or adopt a tool for spec↔code conformance?

**Context.** Bookmark contemplates canonical markdown sources of truth (product overview, user flows, journeys, roles/permissions) plus a check that audits code against those docs: drift report → human agrees → issues → implement. Before building, we want to know whether existing spec-driven development (SDD) tools already solve it.

**Researched:** 2026-11-15 against primary sources (repo templates, CLI source, docs, issues) at Spec Kit v1.4.0 (2026-11-10) and OpenSpec v2.0.0 (2026-11-11).

## One-line answers

- **GitHub Spec Kit**: No standing sync. It has the closest thing to what Bookmark wants — `/speckit-converge`, a post-implementation audit of code vs. that feature's spec/plan/tasks — but it is per-feature, on-demand, agent-run, and writes only new tasks; nothing repo-wide, nothing in CI.
- **OpenSpec**: No. Validation is markdown-structure-only; its `openspec-verify-change` skill audits code against an _active change's_ delta specs (advisory, keyword-search heuristic), and auditing code against the _canonical_ specs is an open feature request by its own users.
- **Verdict**: **BUILD** the drift-audit skill ourselves; optionally borrow OpenSpec's canonical-spec/delta file conventions as the layout for Bookmark's canonical docs. Details and the argument below.

---

## Verdict: GitHub Spec Kit (github/spec-kit, v1.4.0)

Spec Kit's delivered flow is: `/speckit-constitution` → `/speckit-specify` → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement` → `/speckit-converge`, with "Repeat implement and converge until convergence reports `Converged`" ([README.md](https://github.com/github/spec-kit/blob/main/README.md), "Spec-Driven Development" section). Commands are distributed as agent-invocable skills/templates under [`templates/commands/`](https://github.com/github/spec-kit/tree/main/templates/commands).

### Axis 1 — Spec management

Per-feature, not a standing canonical corpus. `specify` creates "a new feature directory under `specs/`" holding `spec.md`, `plan.md`, `tasks.md` ([docs/how-to/evolving-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/evolving-specs.md)). The one standing project-level document is the constitution at `/memory/constitution.md` (referenced throughout [templates/commands/analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md)). What happens to feature artifacts after delivery is explicitly the team's choice: "Spec Kit intentionally leaves teams in control of what happens to `spec.md`, `plan.md`, and `tasks.md` after a feature delivered... None [of the four persistence models] is the default, and none is required" ([docs/how-to/persisting-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/persisting-specs.md)). There is no built-in capability-level canonical spec tree; that pattern exists only as community practice (see README "In the news": "Living Specs in SpecKit", Oct 2026).

### Axis 2 — Drift detection (code vs. spec, at any time)

**Yes — but per-feature and on-demand, not standing.** `/speckit-converge` ("Assess the current codebase against the feature's spec, plan, and tasks, then append any remaining unbuilt work as new tasks", [templates/commands/converge.md](https://github.com/github/spec-kit/blob/main/templates/commands/converge.md)) runs _after_ implement ("This command MUST run only after `__SPECKIT_COMMAND_IMPLEMENT__` has run") and classifies findings as `missing` / `partial` / `contradicts` / `unrequested` — including "implementation that contradicts, exceeds, or falls outside the stated intent". Two hard limits: it is scoped to "the set of source files... in scope for assessment" derived from that one feature's artifacts ("Bound the assessment to these — do not infer scope beyond what the artifacts define"), and it is "not a diff tool and does not track changes... no git, no branch comparison, no history". Nothing scans the repo against a standing corpus of canonical docs.

By contrast, `/speckit-analyze` is pre-implementation and artifact-only: "Identify inconsistencies, duplications, ambiguities, and underspecified items across the three core artifacts (`spec.md`, `plan.md`, `tasks.md`) **before implementation**... MUST run only after `__SPECKIT_COMMAND_TASKS__`" and "STRICTLY READ-ONLY" ([templates/commands/analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md)). Its "Coverage Gaps" are requirements-with-zero-_tasks_; its "Terminology drift" is the same concept named differently across the three markdown files. It never reads source code.

### Axis 3 — Enforcement (gates, CI, binding agent instructions)

Nothing standing or external. The extension hook system (`.specify/extensions.yml`, `hooks.before_implement` / `hooks.after_implement` etc.) fires inside the agent session around Spec Kit commands ([converge.md](https://github.com/github/spec-kit/blob/main/templates/commands/converge.md), [implement.md](https://github.com/github/spec-kit/blob/main/templates/commands/implement.md) hook sections); `implement`'s checklist gate ("STOP and ask... Do you want to proceed with implementation anyway?") is likewise an in-chat prompt, not a CI gate. Workflows are community-curated agent run-lists (e.g. "Chains specify... and converge, with a clarify gate and post-implementation convergence loop", [docs/community/workflows.md](https://github.com/github/spec-kit/blob/main/docs/community/workflows.md)) — still agent sessions, not repository enforcement. Anything CI-shaped is third-party, e.g. the DocGuard extension submission advertises "drift validation, traceability... SARIF/JUnit, MCP, GitHub Actions, and Spec Kit hooks" ([issue #5424](https://github.com/github/spec-kit/issues/5424), community extension [raccioly/docguard](https://github.com/raccioly/docguard)).

### Axis 4 — Conflict arbitration

Explicit, and spec wins. Converge is append-only: "its only possible write is adding remaining work to `tasks.md`. It does not rewrite artifacts to accept code as a replacement for documented intent" ([evolving-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/evolving-specs.md)); constitution MUST violations are "the highest-severity finding and produces a corresponding remediation task" ([converge.md](https://github.com/github/spec-kit/blob/main/templates/commands/converge.md)). For intent changes, the human revises the artifacts first: "The implementation is evidence for the discussion, not a replacement source of requirements" ([evolving-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/evolving-specs.md)). If converge finds nothing, tasks.md stays "byte-for-byte unchanged" and it reports "Converged".

### Axis 5 — Reverse sync (spec updated FROM code)

Deliberately absent from core. "Core has no dedicated command that automatically reconciles differences among `spec.md`, `plan.md`, and `tasks.md`" ([evolving-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/evolving-specs.md)). The flow-back persistence model ("accepted discoveries can inform maintenance edits to any artifact... The team can reconcile `spec.md`, `plan.md`, and `tasks.md` itself or use an extension") is a documented manual/team practice, not tooling ([persisting-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/persisting-specs.md)). Automated living-spec maintenance is only an open exploration: "Explore opt-in persistence extensions for flow-back, flow-forward, and flow-always ('Living')" ([issue #4944](https://github.com/github/spec-kit/issues/4944), open).

---

## Verdict: OpenSpec (Fission-AI/OpenSpec, v2.0.0)

Canonical repo confirmed: [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) (npm `@fission-ai/openspec`). Model: `openspec/specs/<capability>/spec.md` is "Source of truth... How your system currently works"; `openspec/changes/<name>/` holds a proposal, design, tasks, and **delta specs** (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`); archiving "merg[es] its delta specs into the main specs" and preserves the change under `changes/archive/` ([docs/concepts.md](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md)). Workflows are delivered as agent skills (`/openspec-propose`, `/openspec-apply-change`, `/openspec-verify-change`, `/openspec-archive-change`, `/openspec-sync-specs`; expanded profile) ([README.md](https://github.com/Fission-AI/OpenSpec/blob/main/README.md), [skills/](https://github.com/Fission-AI/OpenSpec/tree/main/skills)).

### Axis 1 — Spec management

The strongest of any tool surveyed. Canonical specs live in a capability-partitioned tree (`specs/auth/spec.md`, `specs/payments/spec.md`, ...) with a fixed requirement/scenario format and RFC 2119 keywords ([docs/concepts.md](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md)). All change happens through reviewable delta proposals; history is preserved in `changes/archive/`; versioning is git. The repo dogfoods it at scale (`openspec/specs/*` in its own tree). Rules are enforced mechanically at merge time: a MODIFIED block "carries the whole requirement... `openspec validate` and `openspec archive` both reject one that drops a scenario the main spec still has" ([skills/openspec-sync-specs/SKILL.md](https://github.com/Fission-AI/OpenSpec/blob/main/skills/openspec-sync-specs/SKILL.md)).

### Axis 2 — Drift detection (code vs. spec, at any time)

**No for canonical specs; partial for in-flight changes.** `openspec validate` is purely structural: its validator issues are things like "ADDED ... must include at least one scenario", "Duplicate requirement in ADDED", missing SHALL/MUST (warning), unpaired RENAMED FROM/TO, misplaced delta files, task checkbox/numbering checks ([src/core/validation/validator.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/validation/validator.ts)). It never reads source code — confirmed by a user filing: "`openspec validate`: Only checks Markdown schemas, structure, placeholders, and RFC 2119 keywords inside `openspec/`. It has zero awareness of the git working tree or codebase files" ([issue #2201](https://github.com/Fission-AI/OpenSpec/issues/2201), open).

The `openspec-verify-change` skill does audit a codebase, but only against the **active change's delta requirements**: for each ADDED/MODIFIED requirement "Search codebase for keywords related to the requirement / Assess if implementation likely exists"; for REMOVED requirements it reconstructs the baseline from the main spec or git history and checks the behavior is gone ([skills/openspec-verify-change/SKILL.md](https://github.com/Fission-AI/OpenSpec/blob/main/skills/openspec-verify-change/SKILL.md)). It is explicitly advisory ("Verification is advisory"), heuristic ("Use keyword search, file path analysis, reasonable inference — don't require perfect certainty"), and per-change. Auditing code against `openspec/specs/` does not exist: "there's no equivalent for validating the current implementation against the main specs in `openspec/specs/`. This seems like a gap; why keep 'source of truth' specs when the toolset doesn't provide tools to make direct use of them?" ([issue #880](https://github.com/Fission-AI/OpenSpec/issues/880), open).

### Axis 3 — Enforcement

Only structure is enforceable: `openspec validate` exits non-zero on invalid artifacts, so it is CI-able — and OpenSpec itself gates its own repo's markdown that way (canonical spec [openspec/specs/ci-nix-validation/spec.md](https://github.com/Fission-AI/OpenSpec/blob/main/openspec/specs/ci-nix-validation/spec.md)). There is no code-vs-spec gate anywhere; verify is advisory and even its CRITICAL findings do not block mechanically ("Fix before archiving" is an instruction to the agent, and "Archive retains its own checks" — which are structural). The two `drift`-named files in `src/core/` are unrelated: `profile-sync-drift.ts` detects installed agent-skill/command files drifting from what the current CLI would generate, and `relationship-health.ts` reports a planning store's git ahead/behind ([src/core/profile-sync-drift.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/profile-sync-drift.ts), [src/core/relationship-health.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/relationship-health.ts)). Enforcement requests ("Enforce architecture rules with executable architecture tests (fitness functions)", [#1430](https://github.com/Fission-AI/OpenSpec/issues/1430)) remain open.

### Axis 4 — Conflict arbitration

Human-decided, change-scoped, deadline = archive. "Bring them back in sync before you archive, since archiving makes your specs the record of truth. If the code is now correct, update the delta spec to match what you shipped; if the spec is correct, keep building until the code agrees. `/opsx:verify` surfaces the mismatches." ([docs/faq.md](https://github.com/Fission-AI/OpenSpec/blob/main/docs/faq.md)). After archive, canonical specs are authoritative by convention. One weak automatic signal: bulk archive "excludes a delta whose implementation it could not find" ([skills/openspec-sync-specs/SKILL.md](https://github.com/Fission-AI/OpenSpec/blob/main/skills/openspec-sync-specs/SKILL.md), describing bulk-archive behavior).

### Axis 5 — Reverse sync

Change → spec is excellent (archive merges deltas; `openspec-sync-specs` applies deltas without archiving). Code → spec is manual: the FAQ's remedy for hand-edited code is a human updating the delta spec "to match what you shipped" ([docs/faq.md](https://github.com/Fission-AI/OpenSpec/blob/main/docs/faq.md)). Nothing derives spec updates from code reality.

---

## Secondary survey (short)

- **AWS Kiro** — spec mode produces requirements/design/tasks with review gates; "steering" files (`.kiro/steering/product.md`, `tech.md`, `structure.md`) are always-loaded context, not audited contracts ([Kiro docs: Specs](https://kiro.dev/docs/specs/), [Steering](https://kiro.dev/docs/steering/)). Hooks ([docs](https://kiro.dev/docs/hooks/)) are generic event triggers (`.kiro/hooks/*.json`) that _can_ run prompts/commands on file events, but nothing built-in compares code to spec markdown. IDE-bound, so a non-starter for Bookmark regardless.
- **DocGuard** (community, third party) — a Spec Kit extension advertising "lifecycle registry, drift validation, traceability, safe archival, SARIF/JUnit, MCP, GitHub Actions, and Spec Kit hooks" ([submission #5424](https://github.com/github/spec-kit/issues/5424); [raccioly/docguard](https://github.com/raccioly/docguard)). Evidence the ecosystem wants this and that it is being filled by community add-ons, not core tools; unaudited by GitHub (Spec Kit's catalog policy: "Catalog listings are not audits or endorsements").
- **Concord** (community, third party) — companion CLI offered upstream in OpenSpec [#1387](https://github.com/Fission-AI/OpenSpec/issues/1387) for pre-archive drift/overlap between parallel changes (spec-delta level, not code-level).
- Nothing surveyed offers a standing, deterministic code-vs-canonical-spec auditor. The demand is visible in the open issues themselves (Spec Kit [#4944](https://github.com/github/spec-kit/issues/4944); OpenSpec [#880](https://github.com/Fission-AI/OpenSpec/issues/880), [#2201](https://github.com/Fission-AI/OpenSpec/issues/2201)).

---

## Was the requester's prior right?

> Prior (attributed to the requester): Spec Kit's `/speckit.analyze` checks spec-internal consistency (spec ↔ plan ↔ tasks) BEFORE implementation, not code-vs-spec drift after implementation; OpenSpec is change-proposal-based, also not code-auditing.

**Mostly confirmed, with one material correction.**

- Confirmed for `analyze`: pre-implementation, artifact-only, read-only — quoted directly from [templates/commands/analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md) ("across the three core artifacts... before implementation"; "STRICTLY READ-ONLY").
- **Corrected for Spec Kit overall**: since the `/speckit.converge` command was added (CHANGELOG: "feat: add /speckit.converge command (#3001)"), Spec Kit _does_ audit implemented code against spec/plan/tasks after implementation. The prior's _spirit_ survives — converge is not standing enforcement (per-feature scope, on-demand, agent-run, no CI, no repo-wide canonical corpus) — but the claim "not code-vs-spec drift after implementation" is no longer accurate as stated.
- Confirmed for OpenSpec: change-proposal model, validation is markdown-structure-only, and the closest code audit (`openspec-verify-change`) targets active-change deltas only; canonical-spec-vs-code is an open user request ([#880](https://github.com/Fission-AI/OpenSpec/issues/880)).

---

## Integration friction (vs. Bookmark's conventions)

**Spec Kit.** High ceremony, low fit. Adopting it means `specify init` scaffolding (`.specify/`, `memory/constitution.md`, per-feature `specs/NNN-slug/`), a Python/uv CLI dependency, and migrating Bookmark's existing grilling → to-spec → to-tickets → implement → code-review skill chain onto `/speckit-*` commands — a wholesale replacement of a flow that already works. Its artifact taxonomy (constitution/plan/tasks) doesn't map onto Bookmark's domain docs: root `GLOSSARY.md` and `docs/adr/` have no counterpart, and the Doop design canvas as design source of truth is invisible to it (Spec Kit expects `plan.md`/`design.md` markdown). The one idea worth stealing is converge's shape (findings table → human approval → append tasks → implement), which is nearly exactly the contemplated drift report → human agrees → issues → implement loop.

**OpenSpec.** Moderate friction, better conceptual fit. Its canonical `openspec/specs/<capability>/spec.md` tree is precisely the "canonical markdown sources of truth" Bookmark contemplates, and its skills install into the same `.claude/skills` mechanism Bookmark already uses (README: "These are skills. Most tools invoke them as `/openspec-propose`"). Its change folder (proposal + deltas + tasks + archive) is a heavier cousin of Bookmark's `.scratch/<feature>/` (spec.md + `issues/NN-slug.md` with Status lines), so adopting it would either duplicate or displace the existing local issue tracker. `GLOSSARY.md`/`docs/adr/` again have no first-class home (they could live as capability specs, which is shoehorning), and the Doop canvas remains an unintegrated second design source of truth. Crucially, adopting OpenSpec would _not_ deliver the audit — it would deliver file conventions and structure validation, with the actual drift check still to be built (its own users asked for exactly that in [#880](https://github.com/Fission-AI/OpenSpec/issues/880)).

---

## BUILD vs ADOPT

**BUILD.** Build a custom spec-conformance skill in `.claude/skills/`, and — optional hybrid — lay Bookmark's canonical docs out in an OpenSpec-inspired structure (`Requirement:`/`Scenario:`-anchored markdown per capability) so the auditor has stable anchors to check against.

The strongest single piece of evidence: **the feature Bookmark wants does not exist in either tool, and both communities say so themselves.** OpenSpec users filed "no equivalent for validating the current implementation against the main specs in `openspec/specs/`... seems like a gap" ([#880](https://github.com/Fission-AI/OpenSpec/issues/880), open) and "openspec validate... has zero awareness of the git working tree or codebase files" ([#2201](https://github.com/Fission-AI/OpenSpec/issues/2201), open); Spec Kit leaves living-spec maintenance to "teams and community tooling" ([#4944](https://github.com/github/spec-kit/issues/4944), open). Adopting Spec Kit to get `converge` means importing its entire constitution/plan/tasks ceremony and CLI for one command whose scope (single feature's spec/plan/tasks) doesn't match Bookmark's target (canonical product docs vs. whole codebase). Adopting OpenSpec buys conventions and structural validation but still leaves the audit to be written — the auditor is the hard part, and it would be custom either way. Bookmark already has the delivery-side counterpart (its `code-review` skill already asks "does the code match what the originating issue/spec asked for?" for branches), so the standing drift-report skill over canonical docs is the missing half, and a skill is exactly the right packaging for it. The human-in-the-loop arbitration both tools converge on (spec wins unless a human says otherwise) can be inherited directly into the skill's design at zero cost.

---

## Sources

Primary (all fetched 2026-11-15):

- Spec Kit README (v1.4.0 tree): https://github.com/github/spec-kit/blob/main/README.md
- Spec Kit command templates: https://github.com/github/spec-kit/tree/main/templates/commands — specifically [analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md), [converge.md](https://github.com/github/spec-kit/blob/main/templates/commands/converge.md), [implement.md](https://github.com/github/spec-kit/blob/main/templates/commands/implement.md), plus specify/plan/tasks/clarify/constitution/checklist descriptions
- Spec Kit docs: [evolving-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/evolving-specs.md), [persisting-specs.md](https://github.com/github/spec-kit/blob/main/docs/how-to/persisting-specs.md), [community/workflows.md](https://github.com/github/spec-kit/blob/main/docs/community/workflows.md)
- Spec Kit CHANGELOG (converge provenance, #3001/#3181/#4621): https://github.com/github/spec-kit/blob/main/CHANGELOG.md
- Spec Kit issue #4944 (living-specs exploration, open): https://github.com/github/spec-kit/issues/4944
- Spec Kit issue #5424 (DocGuard extension submission): https://github.com/github/spec-kit/issues/5424
- OpenSpec README (v2.0.0 tree): https://github.com/Fission-AI/OpenSpec/blob/main/README.md
- OpenSpec docs/concepts.md: https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md
- OpenSpec docs/faq.md: https://github.com/Fission-AI/OpenSpec/blob/main/docs/faq.md
- OpenSpec skills: [openspec-verify-change/SKILL.md](https://github.com/Fission-AI/OpenSpec/blob/main/skills/openspec-verify-change/SKILL.md), [openspec-sync-specs/SKILL.md](https://github.com/Fission-AI/OpenSpec/blob/main/skills/openspec-sync-specs/SKILL.md)
- OpenSpec CLI source: [src/commands/validate.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/commands/validate.ts), [src/core/validation/validator.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/validation/validator.ts), [src/core/archive.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/archive.ts), [src/core/profile-sync-drift.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/profile-sync-drift.ts), [src/core/relationship-health.ts](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/relationship-health.ts)
- OpenSpec canonical spec for validate: https://github.com/Fission-AI/OpenSpec/blob/main/openspec/specs/cli-validate/spec.md
- OpenSpec issues (open): [#880](https://github.com/Fission-AI/OpenSpec/issues/880) (validate code vs living specs), [#2201](https://github.com/Fission-AI/OpenSpec/issues/2201) (`openspec drift`), [#1387](https://github.com/Fission-AI/OpenSpec/issues/1387) (pre-archive drift, concord), [#1430](https://github.com/Fission-AI/OpenSpec/issues/1430) (fitness functions)

Secondary:

- Kiro docs: [Specs](https://kiro.dev/docs/specs/), [Steering](https://kiro.dev/docs/steering/), [Hooks](https://kiro.dev/docs/hooks/)
- DocGuard: https://github.com/raccioly/docguard
- Concord: https://github.com/lucinate-ai/concord (via OpenSpec #1387)

Release timestamps: Spec Kit v1.4.0 (2026-11-10), OpenSpec v2.0.0 (2026-11-11), from each repo's latest-release API.
