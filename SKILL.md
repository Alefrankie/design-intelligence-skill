---
name: design-intelligence-skill
description: Always-on design rules for any change to user interface code or visible text, on any platform, and for any design question, proposal or review. Use it before editing components, views, styles, layout, theme, icons, motion or translation catalogs, even when the user does not mention design. Also use it to simulate realistic users of an app and report what annoys them or makes them leave.
---

# Design Intelligence (DIS)

DIS holds every interface to two things at once: the art direction the user approved for the app, and a baseline of premium execution, the care of a product with a multimillion-dollar design and engineering budget. [rules.md](rules.md) is the checklist; this file is the workflow.

## When it applies

Always, without being asked: any change to user interface code or visible text on any platform (components, views, screens, styles, layout, theme, icons, motion, translation catalogs), and any design question, proposal, plan or review. When unsure whether a change touches the UI, treat it as UI. Keep the requested scope: assess the affected components, states and flows, including shared controls they use.

Only [global.md](global.md), a trigger of about 90 words, is loaded in every session: `tools/install.mjs` places it in each agent's user-level instructions, and it tells the agent to ignore DIS for anything that is not UI. Everything else loads only for UI work: this file and rules.md when the agent reads them, and [procedure.md](procedure.md), which the hook injects at the first UI edit of a session.

## Workflow

1. **Load the context.** Read [rules.md](rules.md) in full. Walk up from the files in scope to the app's `.design-intelligence/` folder and read `direction.md` (including its confirmed preferences) and `components.md`. Read the project's instructions (AGENTS.md, CLAUDE.md) and product context for where tokens, shared components and texts live.
2. **Initialize if needed.** If the app has no valid direction record, run [Initialization](#initialization) first, keeping the original request to resume afterwards.
3. **Decide.** Apply [Design judgment](rules.md#design-judgment). Resolve routine choices yourself; involve the user only when a choice changes the agreed direction. Before a new screen or a large change with several reasonable solutions, let the user pick one from a page: [Choose before building](rules.md#process). For other open design questions follow the iteration loop in rules.md.
4. **Implement.** Take colour, type, spacing, radius, motion and copy from the project's tokens and translation catalog, never literals. Reuse or extend the components in `components.md` instead of making local copies, and update `components.md` in the same change when a component is validated or removed.
5. **Record preferences.** When the user states a preference or corrects a design, add it to the confirmed preferences section of `direction.md` in the same turn, not to an agent's memory.
6. **Verify.** Run `dis-lint` when the app has `.design-intelligence/` (see [Tools](#tools)): add no new findings and fix the ones on lines you touched. Launch the app (a test instance, not the user's working window), `shot` the screen before the first edit and again when it is done, and `compare` the two with `--expect` on the area meant to change: fix what changed outside it and give the user the page it writes. Run `tools/dis-capture.mjs` for every rule tagged *(runtime)* or *(motion)* that the change affects: `frames --key`/`--click` for transitions, focus and overlays, `frames --focus` for stability, `shot` to compare with a board. Exercise each state change in both directions per [Verification](rules.md#verification). On the web, run `tools/dis-views.mjs` on every changed screen, fix what it numbers, and cite its manifest for Contrast, Text scaling and Text expansion. Without a capture those rules are unverified.
7. **Use it as a user.** After every UI change, without being asked, one invented user of the app tries to reach their goal through the changed screen, in the running test instance: [A visit after every change](simulation.md#a-visit-after-every-change). Fix what stops or annoys them, and let the same person try again until they are satisfied; someone new then takes their place.
8. **Consult the panel.** After Impeccable or another design skill works on a screen, in a design review, and on new or redesigned screens, DIS judges first and then consults the supporting judges as [judges.md](judges.md) describes. DIS has the last word.
9. **Fix before reporting.** Every rule you find violated within the scope, on lines you touched or on siblings your change made fail, you fix in the same turn, then re-run the check that found it. Every rule left unverified that you can verify yourself (launch a test instance, run `dis-capture`, run `dis-lint`), you verify. Do not hand the user a next step you could take; a rule stays open only when fixing or verifying it needs something you do not have (a decision that changes the agreed direction, a credential, hardware, a platform without capture).
10. **Report.** End the reply with the [report](#report).

## Initialization

Initialization is complete when the app has current product context and a recorded art direction the user chose or accepted.

1. Read the existing product context and reuse any documented prior initialization; complete only what is missing, in the project's established format. In an app with code and no record, run `node tools/dis-init.mjs --app <appDir>` first: it drafts the record and the component inventory from what the code shows, with the questions to put to the user. When the draft counts dozens of loose colours, offer `dis-palette`.
2. Establish the art direction. If a visual system exists, summarize its direction so the user can adopt it. Honour a direction already chosen in the brief. For an open decision, present alternatives on a representative screen, showing how each changes hierarchy, grouping, density and interaction, not only colours or adjectives. If neither the record nor the brief contains an accepted direction, ask the user to choose or confirm one and wait before editing the UI.
3. Save it to `.design-intelligence/direction.md` (once the user has accepted it, complete the drafts, rename them to `direction.md` and `components.md`, and never leave a `.draft.md` behind), linking to the existing design system so tokens and components keep one source of truth, then resume the original request.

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

Every reply that changes or evaluates UI ends with a short DIS report of what DIS fixed and of what is still open. Satisfied and not-applicable rules, and siblings that passed, are left out:

```markdown
### DIS — 2 fixed · 1 open · Action required

**Fixed**
- **Actionable errors (fixed):** the error block showed the raw I/O message; it now shows a plain title and Retry, with the detail behind Copy (src/ArtifactsPanel.svelte:91).
- **Keyboard reach (fixed):** the collapsed tab took no focus; it is now a tab stop with a visible amber ring, checked with Tab (dis-capture-2026-01-31.json).

**Needs attention**
- **Anchored input (unverified):** the short-window steps need a phone build and none can run on this machine → *run them on a device* (src/Composer.svelte:40).

**User visit:** Rosa, 61, large text, wanted to retry a failed upload from her phone. She found Retry at the first look and it worked; before the fix she read an error code and left.
```

**Fixed** lists every finding DIS corrected in this turn, each with what was wrong, what changed and the `file:line` or capture that shows it. **Needs attention** holds only what DIS could not close itself, and says why (see step 9 of the workflow); never a step DIS could have taken. When nothing was fixed and nothing is open, the report is the single line `### DIS — All good · No action needed`; when everything found was fixed, it is `### DIS — N fixed · No action needed` followed by the **Fixed** list. Write it in the conversation's language (for example `Corregido`, `Qué requiere tu atención`, `Incumplida`, `Sin verificar`, `Todo bien · Sin acciones pendientes` in Spanish), keeping the exact rule names from `rules.md`. Each entry is one short sentence with the `file:line` or capture reference at the end in parentheses. Still check every rule and every sibling that shares the changed component, token or helper (the hook names them); report a sibling only when it now fails a rule. Loading the context does not establish compliance, and a passing build or lint does not verify behaviour: anything not exercised that a rule needs is unverified and goes in the report. For reviews and advice, report findings within the requested scope and summarize material violations and unverified checks.

The hook checks this mechanically (see [Tools](#tools)); it cannot see whether a cited line really does what the entry says, so cite precisely.

## User simulation

DIS always behaves as a user of the app, at two sizes:

- **A visit**, after every UI change: one person, one goal, the changed screen and the way to it. It is part of [the workflow](#workflow) and goes in the report as `**User visit:**`.
- **A full simulation**, when it is asked for or when a main flow is reviewed or redesigned, as described next.

When the user asks to simulate users, or asks what annoys people, why they leave or whether the app feels welcoming, follow [simulation.md](simulation.md): six to ten invented people use a test copy of the app with a real browser, each with a goal, and the report says what happened to them, with screenshots, measurements and who would come back. After the changes, the same people repeat the visit. A simulation is a review: it changes no UI by itself, and its findings do not replace the rules.

Cover **every kind of account** the app has, not only the most common one: a business account has its own goals, its own first day and its own reasons to leave.

## Impeccable and the other judges

Impeccable designs; DIS is the main judge of the result, supported by `unslop-anything` and `unslop` ([judges.md](judges.md)).

When the user explicitly invokes Impeccable, preserve its operation and arguments, load its installed instructions, use the target app as its working directory, and apply DIS during that workflow. If it is not installed, say so and continue the design work with the available tools. DIS does not depend on it.

## Tools

Automated checks are adapters with limited coverage; their absence never disables the rules.

- **`tools/install.mjs`** (or `install.ps1`) installs DIS globally, with no dependency on any launcher: links the skill, writes `global.md` into the user-level instructions of Claude Code (`~/.claude`, `$CLAUDE_CONFIG_DIR`), Codex (`~/.codex`, `$CODEX_HOME`) and Gemini/Antigravity (`~/.gemini/GEMINI.md`), and registers the hooks. Tools that give agents their own config folder per account can list those folders in `~/.agents/dis-profiles.json` (`{ "claude": ["…/accounts/claude/*"], "codex": [] }`, `*` matching one path segment). Idempotent; run it again after adding a profile, updating or moving the clone. `--check` reports what is missing without writing; `--uninstall` removes the links, instruction blocks and hooks it added and leaves everything else intact.
- **`tools/dis-hook.mjs`** runs as a Claude Code and Codex hook in every project. Before a UI edit it records the file's dis-lint findings as a baseline (and, in Claude Code, reminds the agent of rules.md, direction.md and components.md); after the edit it reports only the findings the edit added. When the turn ends after UI edits it validates the reply with `tools/dis-reply.mjs`: every report entry starts with a rule name from rules.md and has a status with its detail; a fixed entry cites the `file:line` or the capture that shows the fix; an open entry says what is missing; cited `file:line` references and screenshots exist; and every rule dis-lint still reports for the edit is listed as open, never as fixed. Satisfied rules stay out of the report; if one is listed anyway, it needs real evidence. Sibling files (untouched UI files that share the edited component, function or identifiers) are named to the agent to check, but appear in the report only when they fail. It blocks up to 3 times per batch of edits and 6 per session, then tells the user the reply is unverified. Web UI files (`.svelte`, `.vue`, `.tsx`, `.jsx`, `.html`, `.astro`, `.css`, `.scss`, `.sass`, `.less`) count everywhere; native files (`.rs`, `.swift`, `.kt`, `.dart`, `.xaml`) count only under the configured UI source directory of an initialized app. Tests: `node --test tests/`.
- **`tools/dis-lint.mjs`**: `node tools/dis-lint.mjs --app <appDir> --all [--verbose]`. Checks the direction record, and gives every UI technology the same static checks: literal colours, literal motion durations, literal spacing, radii of 10 px or more, literal visible text, and menus or popovers built in place instead of the shared component. In Svelte, Vue, Astro, HTML, CSS and React, text is checked only when the app has a translation catalog and spacing only when it has spacing tokens. Those files also get entrance animations that fill `both`, native `<select>`, hand-made dialogs, local fixed bottom bars, redeclared global classes and menu actions that confirm through a separate dialog; with `--all`, shared components nothing imports. Rust/GPUI, React (TSX/JSX), SwiftUI, Jetpack Compose and Flutter are covered with patterns for each (`deferred(` overlays, `Text("…")`, `Modifier.padding(12.dp)`, `Duration(milliseconds: …)`, and so on); token definitions (`const`/`static`, upper-case constants) and Rust code after `#[cfg(test)]` are exempt. Allow the shared component's file under `allow.menu`, the theme under `allow.hex`. Layout, focus and what moves on screen cannot be proven from source: that is `dis-capture`'s job. A line ending in `dis-lint-ignore` is skipped; say why in the reply. In stylesheets, markup and React, a literal value comes with the token of the app that matches it or is closest: a suggestion to choose by meaning, not an automatic replacement.
- **`tools/dis-init.mjs`**: `node tools/dis-init.mjs --app <appDir> [--lang en|es] [--dry-run]`. Drafts `direction.draft.md` and `components.draft.md` for [Initialization](#initialization): colours, type, themes, copy and patterns found in the code, the components used in two or more files, and a suggested `lint.json`. A draft is not an accepted direction, and existing files are never overwritten.
- **`tools/dis-capture.mjs`**: runtime evidence for any UI technology. It captures the composed window from the outside (GPUI, WinUI, Electron, browsers, Flutter and Qt look the same to it) and judges the frames itself: `frames --pid <pid> --key "{TAB}"` (or `--click x,y`) triggers the interaction and reports **motion** (`animated: N frames over T ms`, `cut`, or `none`), **edges** (whether what appeared reaches a window edge, so an overlay may be cut) and **focus** (whether Tab produced a visible indicator); `frames --focus` without a trigger reports **stability** (anything that moved while nothing was done); `shot` takes one capture and flags a blank one. `compare <before> <after>` takes two manifests, or two PNGs of the same width such as Playwright screenshots, full pages included, on any platform: it writes a page for the user with both screens, what changed framed and enlarged, what only moved and by how much, and with `--expect x,y,w,h` (repeatable) it reports what changed **outside** that area; `--lang es` writes it in Spanish. A clock or other live data shows up as a change. It writes images and a `dis-capture-*.json` manifest to `<app>/.design-intelligence/evidence/` (git-ignored), and removes the captures of DIS there that are more than 30 days old: copy elsewhere the ones a document must keep. Cite the manifest: the hook accepts a *(runtime)* rule as satisfied only with a manifest captured after the edit, and a *(motion)* rule only with an `animated` verdict in its own entry, and rejects a satisfied rule that a cited verdict contradicts. Triggers take focus, so drive a test instance. Windows supports `shot` and `frames`. macOS supports `shot` (via `screencapture`; the app running the agent needs the Screen Recording permission) but not `frames`, because its capture is too slow to judge motion, so *(motion)* rules stay unverified there. On other platforms it reports that capture is unavailable and those rules stay unverified. Pass the `--pid` you launched even when it is only the parent, such as `npm start`: the window of a child process is found. Tests: `powershell -File tests/capture-scenarios.ps1`.
- **`tools/dis-views.mjs`** (web): `node tools/dis-views.mjs --app <appDir> --url <local address>`. One screen in six versions at once (phone, the other theme, text at 200%, 320 px, texts 40% longer or `--locale`, desktop) on one page for the user, with what goes off the screen, cut text and low text contrast measured, numbered and marked. Contrast is measured against the pixels behind each text; over a photo or gradient it may say it could not. `--session` enters signed in with a session of `dis-persona`; `--before <module>` opens a menu or dialog first. It waits for a slow screen, looks at the whole of a list that scrolls on its own, and stops when there is no text to check; when the app went to another address, such as its sign-in, the page and the verdicts say so. It does not see placeholders, icons, hover states or shadow roots. Exit code 1 when something fails. It writes a `dis-capture-*.json` manifest.
- **`tools/dis-options.mjs`**: `node tools/dis-options.mjs <options.json> --app <appDir>`. The page for [Choose before building](rules.md#process): two to four solutions, each a sketch written with the app's tokens, with what is for and against it and your recommendation. Draw the real screen with representative content, not only the part that changes. `--choose B [--because "…"]` records the answer under the screen decisions of `direction.md`. `--help` shows the format of the file. The user can choose on the page and copy the answer; what they add goes in `--because` or changes the sketch.
- **`tools/dis-palette.mjs`** (web): `node tools/dis-palette.mjs --app <appDir>`. Groups the loose colours that look almost the same into a page for the user and a plan. Nothing changes until the user says which groups to keep, their names and which colours stay apart; they can answer on the page and paste it here ("1 as --ink (apart: 1b)"); write that in the plan it names and run `--apply <plan>`, which creates the tokens and replaces the uses, dark values included when the theme is written over the class names. Start from a clean git tree, replace by hand what it lists, and `compare` the main screens before and after in every theme.
- **`tools/dis-guide.mjs`** (web): `node tools/dis-guide.mjs --app <appDir> [--url <local address>]...`. The design of the app on one page, read from the code: direction, colours with their uses, type, shared components and what is left to tidy up. With the app running in development, it draws the components found on each `--url`. Offer it when the user asks what the design consists of, and run it again instead of editing it.
- **`tools/dis-trend.mjs`**: `node tools/dis-trend.mjs --app <appDir> [--weeks 12]`. Whether the design gets tidier or messier, from the git history: the findings of each week with today's rules, next to the size of the app, what kind rose and in which files. For when the user asks how it is going or whether it is time to tidy up.
- **`tools/dis-status.mjs`**: `node tools/dis-status.mjs --app <appDir>`. How the app is doing on one page: the direction, the findings now and twelve weeks ago, the agents of this computer, who is waiting for a fix, one next step and links to every page DIS wrote. For when the user asks how the app is, what DIS does here or where a page was. The next step is a suggestion: do not start it unasked.
- **`tools/dis-persona.mjs`**: browser helpers for a [user simulation](simulation.md), with the Playwright of the app under test: one persona per browser with its own device, language and session, screenshots, a side-by-side contact sheet, 200% text and measurements of what shows on the first screen. It refuses any address that is not this machine. The report starts from `templates/simulation-report.html`.
- **`tools/dis-people.mjs`**: the simulated people an app has not satisfied yet, each with a visit that can be repeated: `node tools/dis-people.mjs --app <appDir>` lists them, `visit [name] --base <local address>` repeats their visit from zero and compares its numbers with the first one, and `happy <name>` removes them once they are satisfied. Nobody satisfied is kept: [People who are not satisfied yet](simulation.md#people-who-are-not-satisfied-yet).
- **`tools/dis-check.mjs`**: the findings a change adds, whoever wrote it: what is staged, or with `--base <ref>` a whole branch, for CI. Older findings never count. `--install` runs it before every commit of a repository; do that only when the user asks for it.
- **`tools/dis-overlay-check.js`**: load it into a running web page and run `disOverlayCheck({ sideEffects })` to check that every popup whose trigger is in view opens inside the viewport and on top; an empty list means no trigger was in view, not a pass. Tests: `node tests/overlay-scenarios.mjs --app <an app with Playwright>`.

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
