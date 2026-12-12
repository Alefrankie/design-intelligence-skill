---
name: design-intelligence-skill
description: Always-on design rules for any change to user interface code or visible text, on any platform, and for any design question, proposal or review. Use it before editing components, views, styles, layout, theme, icons, motion or translation catalogs, even when the user does not mention design.
---

# Design Intelligence (DIS)

DIS holds every interface to two things at once: the art direction the user approved for the app, and a baseline of premium execution, the care of a product with a multimillion-dollar design and engineering budget. [rules.md](rules.md) is the checklist; this file is the workflow.

## When it applies

Always, without being asked: any change to user interface code or visible text on any platform (components, views, screens, styles, layout, theme, icons, motion, translation catalogs), and any design question, proposal, plan or review. When unsure whether a change touches the UI, treat it as UI. Keep the requested scope: assess the affected components, states and flows, including shared controls they use.

Only [global.md](global.md), a trigger of about 90 words, is loaded in every session: `tools/install.mjs` places it in each agent's user-level instructions, and it tells the agent to ignore DIS for anything that is not UI. Everything else loads only for UI work: this file and rules.md when the agent reads them, and [procedure.md](procedure.md), which the hook injects at the first UI edit of a session.

## Workflow

1. **Load the context.** Read [rules.md](rules.md) in full. Walk up from the files in scope to the app's `.design-intelligence/` folder and read `direction.md` (including its confirmed preferences) and `components.md`. Read the project's instructions (AGENTS.md, CLAUDE.md) and product context for where tokens, shared components and texts live.
2. **Initialize if needed.** If the app has no valid direction record, run [Initialization](#initialization) first, keeping the original request to resume afterwards.
3. **Decide.** Apply [Design judgment](rules.md#design-judgment). Resolve routine choices yourself; involve the user only when a choice changes the agreed direction. For open design questions follow the iteration loop in rules.md.
4. **Implement.** Take colour, type, spacing, radius, motion and copy from the project's tokens and translation catalog, never literals. Reuse or extend the components in `components.md` instead of making local copies, and update `components.md` in the same change when a component is validated or removed.
5. **Record preferences.** When the user states a preference or corrects a design, add it to the confirmed preferences section of `direction.md` in the same turn, not to an agent's memory.
6. **Verify.** Run `dis-lint` when the app has `.design-intelligence/` (see [Tools](#tools)): add no new findings and fix the ones on lines you touched. Launch the app (a test instance, not the user's working window) and run `tools/dis-capture.mjs` for every rule tagged *(runtime)* or *(motion)* that the change affects: `frames --key`/`--click` for transitions, focus and overlays, `frames --focus` for stability, `shot` to compare with a board. Exercise each state change in both directions per [Verification](rules.md#verification). Without a capture those rules are unverified.
7. **Report.** End the reply with the [checklist](#report).

## Initialization

Initialization is complete when the app has current product context and a recorded art direction the user chose or accepted.

1. Read the existing product context and reuse any documented prior initialization; complete only what is missing, in the project's established format.
2. Establish the art direction. If a visual system exists, summarize its direction so the user can adopt it. Honour a direction already chosen in the brief. For an open decision, present alternatives on a representative screen, showing how each changes hierarchy, grouping, density and interaction, not only colours or adjectives. If neither the record nor the brief contains an accepted direction, ask the user to choose or confirm one and wait before editing the UI.
3. Save it to `.design-intelligence/direction.md`, linking to the existing design system so tokens and components keep one source of truth, then resume the original request.

### Direction record

`direction.md` starts with frontmatter:

```yaml
---
decision: docs/decisions/DR-0012-visual-direction.md   # accepted decision record: id or path
accepted: 2026-01-31                                    # YYYY-MM-DD
components: components.md
---
```

Then: the product it covers and a link to its product context; the decision and its visible consequences (hierarchy, density, type, colour roles, motion, materials); a **confirmed preferences** section listing what the user decided in conversation, each as a rule; and any screen-level sub-decisions. Never narrow or replace the direction to fit one screen: record a screen-level choice as a sub-decision under it. Changing the direction itself needs the user's acceptance and a new or updated decision record. An empty file, an undecided proposal or another app's direction does not count.

## Native apps

When a requested live-variant workflow only supports the web and the target is native, show the variants as static boards: the current screen beside three distinct variants with representative content and relevant states. Reuse the project's artifact format when there is one, label proposed states as proposals, and implement only the selected variant with the user's later changes.

For runtime verification, identify the process and window of the intended build and test profile, and use isolated test data when changes are needed. Confirm window identity and visibility before interacting or capturing, and check that each capture shows that window in the intended state. Compare the running screen with the chosen board and exercise the affected transitions and window sizes. If capture or interaction fails, try another native method; if none works, report the checks as unverified with the missing evidence. Close only the process you started.

## Report

Every reply that changes or evaluates UI ends with a short DIS report that lists only what fails — violated and unverified rules. Satisfied and not-applicable rules, and siblings that passed, are left out:

```markdown
### DIS — 1 failing · Action required

**Needs attention**
- **Anchored input (unverified):** short-window steps were not run because no capture tool was available → *run `dis-capture` or accept unverified*.
```

When nothing fails, the report is the single line `### DIS — All good · No action needed`. Write it in the conversation's language (for example `Qué requiere tu atención`, `Incumplida`, `Sin verificar`, `Todo bien · Sin acciones pendientes` in Spanish), keeping the exact rule names from `rules.md`. Each entry names its status and a concrete next step in one short sentence, with the `file:line` or capture reference at the end in parentheses. Still check every rule and every sibling that shares the changed component, token or helper (the hook names them); report a sibling only when it now fails a rule. Loading the context does not establish compliance, and a passing build or lint does not verify behaviour: anything not exercised that a rule needs is unverified and goes in the report. For reviews and advice, report findings within the requested scope and summarize material violations and unverified checks.

The hook checks this mechanically (see [Tools](#tools)); it cannot see whether a cited line really does what the entry says, so cite precisely.

## Impeccable

When the user explicitly invokes Impeccable, preserve its operation and arguments, load its installed instructions, use the target app as its working directory, and apply DIS during that workflow. If it is not installed, say so and continue the design work with the available tools. DIS does not depend on it.

## Tools

Automated checks are adapters with limited coverage; their absence never disables the rules.

- **`tools/install.mjs`** (or `install.ps1`) installs DIS globally, with no dependency on any launcher: links the skill, writes `global.md` into the user-level instructions of Claude Code (`~/.claude`, `$CLAUDE_CONFIG_DIR`), Codex (`~/.codex`, `$CODEX_HOME`) and Gemini/Antigravity (`~/.gemini/GEMINI.md`), and registers the hooks. Tools that give agents their own config folder per account can list those folders in `~/.agents/dis-profiles.json` (`{ "claude": ["…/accounts/claude/*"], "codex": [] }`, `*` matching one path segment). Idempotent; run it again after adding a profile, updating or moving the clone. `--check` reports what is missing without writing; `--uninstall` removes the links, instruction blocks and hooks it added and leaves everything else intact.
- **`tools/dis-hook.mjs`** runs as a Claude Code and Codex hook in every project. Before a UI edit it records the file's dis-lint findings as a baseline (and, in Claude Code, reminds the agent of rules.md, direction.md and components.md); after the edit it reports only the findings the edit added. When the turn ends after UI edits it validates the reply with `tools/dis-reply.mjs`: every checklist entry starts with a rule name from rules.md and has a status plus evidence, reason or missing evidence; cited `file:line` references and screenshots exist; no rule that dis-lint still reports for the edit is marked satisfied; a satisfied entry backed only by runtime claims needs real runtime evidence; and every rule dis-lint still reports for the edit is listed as failing. Sibling files (untouched UI files that share the edited component, function or identifiers) are named to the agent to check, but appear in the report only when they fail. It blocks up to 3 times per batch of edits and 6 per session, then tells the user the reply is unverified. Web UI files (`.svelte`, `.vue`, `.tsx`, `.jsx`, `.html`, `.astro`, `.css`, `.scss`, `.sass`, `.less`) count everywhere; native files (`.rs`, `.swift`, `.kt`, `.dart`, `.xaml`) count only under the configured UI source directory of an initialized app. Tests: `node --test tests/`.
- **`tools/dis-lint.mjs`**: `node tools/dis-lint.mjs --app <appDir> --all [--verbose]`. Checks the direction record, and gives every UI technology the same static checks: literal colours, literal motion durations, literal spacing, radii of 10 px or more, literal visible text, and menus or popovers built in place instead of the shared component. Svelte, Vue and CSS also get entrance animations that fill `both`, native `<select>`, hand-made dialogs, local fixed bottom bars, redeclared global classes and menu actions that confirm through a separate dialog; with `--all`, shared components nothing imports. Rust/GPUI, React (TSX/JSX), SwiftUI, Jetpack Compose and Flutter are covered with patterns for each (`deferred(` overlays, `Text("…")`, `Modifier.padding(12.dp)`, `Duration(milliseconds: …)`, and so on); token definitions (`const`/`static`, upper-case constants) and Rust code after `#[cfg(test)]` are exempt. Allow the shared component's file under `allow.menu`, the theme under `allow.hex`. Layout, focus and what moves on screen cannot be proven from source: that is `dis-capture`'s job. A line ending in `dis-lint-ignore` is skipped; say why in the reply.
- **`tools/dis-capture.mjs`**: runtime evidence for any UI technology. It captures the composed window from the outside (GPUI, WinUI, Electron, browsers, Flutter and Qt look the same to it) and judges the frames itself: `frames --pid <pid> --key "{TAB}"` (or `--click x,y`) triggers the interaction and reports **motion** (`animated: N frames over T ms`, `cut`, or `none`), **edges** (whether what appeared reaches a window edge, so an overlay may be cut) and **focus** (whether Tab produced a visible indicator); `frames --focus` without a trigger reports **stability** (anything that moved while nothing was done); `shot` takes one capture and flags a blank one. It writes images and a `dis-capture-*.json` manifest to `<app>/.design-intelligence/evidence/` (git-ignored). Cite the manifest: the hook accepts a *(runtime)* rule as satisfied only with a manifest captured after the edit, and a *(motion)* rule only with an `animated` verdict in its own entry, and rejects a satisfied rule that a cited verdict contradicts. Triggers take focus, so drive a test instance. Windows supports `shot` and `frames`. macOS supports `shot` (via `screencapture`; the app running the agent needs the Screen Recording permission) but not `frames`, because its capture is too slow to judge motion, so *(motion)* rules stay unverified there. On other platforms it reports that capture is unavailable and those rules stay unverified. Tests: `powershell -File tests/capture-scenarios.ps1`.
- **`tools/dis-overlay-check.js`**: load it into a running web page and run `disOverlayCheck({ sideEffects })` to check that every popup opens inside the viewport and on top.

Configure the linter in `<appDir>/.design-intelligence/lint.json` (every key optional):

```json
{
  "src": "src",
  "globalsCss": "src/app.css",
  "componentsDir": "src/lib/components",
  "ignore": ["routes/voice-*"],
  "allow": { "hex": ["theme.rs"], "motion": [], "copy": [] },
  "rust": { "motionCalls": ["Animation::new", "phase", "pulse"], "textCalls": ["child", "label", "tooltip", "placeholder", "title", "Tooltip::new"] },
  "sideEffects": [".set .mark"]
}
```

For a Rust app, point `src` at the UI crate's source directory, allow the theme file under `allow.hex`, and set `rust.motionCalls` and `rust.textCalls` to the project's helpers.
