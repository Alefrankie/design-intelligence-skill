# Design Intelligence (DIS)

Always-on design rules for AI coding agents that edit user interfaces.

DIS keeps every UI change an agent makes consistent with two things at once: the art direction you approved for the app, and a baseline of premium execution. It works in any project and on any platform (web, Rust/GPUI, SwiftUI, Jetpack Compose, Flutter, WinUI…), with Claude Code, Codex and Gemini/Antigravity, and it stays out of the way for backend, data and tooling work.

## How it works

- **A tiny always-loaded trigger.** Only [`global.md`](global.md) (about 90 words) is added to each agent's user-level instructions. It tells the agent to apply DIS to UI work and to ignore it otherwise.
- **The full procedure loads on demand.** [`SKILL.md`](SKILL.md) (workflow), [`rules.md`](rules.md) (the checklist) and [`procedure.md`](procedure.md) are read only when a task touches the UI. The hook injects the procedure at the first UI edit of a session.
- **Per-app direction.** Each app keeps a `.design-intelligence/` folder with `direction.md` (the accepted art direction and the preferences you confirmed in conversation) and `components.md` (the shared components to reuse). Agents follow it instead of asking again.
- **Mechanical enforcement.** A Claude Code / Codex hook lints every UI edit against a baseline, reports only the findings the edit introduced, and, at the end of the turn, validates that the reply ends with a complete `DIS checklist` backed by real evidence (`file:line` references that exist, runtime captures from this session, sibling files accounted for).

## Install

Requires a recent [Node.js](https://nodejs.org) (tested with Node 26). No npm dependencies.

```sh
git clone https://github.com/Alefrankie/design-intelligence-skill.git
cd design-intelligence-skill
node tools/install.mjs          # install or update
node tools/install.mjs --check  # report what is missing or outdated, without writing
```

On Windows you can also run `./install.ps1` (or `./install.ps1 -Check`).

The installer is idempotent. It:

1. links the skill into `~/.agents/skills` and each Claude Code profile's skills folder;
2. writes `global.md` as a marked block into the user-level instructions of
   - Claude Code: `~/.claude/CLAUDE.md` and `$CLAUDE_CONFIG_DIR/CLAUDE.md`
   - Codex: `~/.codex/AGENTS.md` and `$CODEX_HOME/AGENTS.md`
   - Gemini CLI / Antigravity: `~/.gemini/GEMINI.md`
3. registers `tools/dis-hook.mjs` in every Claude Code `settings.json` and Codex `hooks.json`.

If a tool gives agents one config folder per account, list those folders in `~/.agents/dis-profiles.json` (`*` matches one path segment) and run the installer again:

```json
{ "claude": ["C:/path/to/accounts/claude/*"], "codex": ["C:/path/to/accounts/codex/*"] }
```

## Using it in an app

The first time an agent works on the UI of an app without a direction record, DIS asks it to establish one: summarize the existing visual system or present alternatives, let you choose, and save the result to `.design-intelligence/direction.md`:

```yaml
---
decision: docs/decisions/DR-0012-visual-direction.md   # accepted decision record: id or path
accepted: 2026-01-31                                    # YYYY-MM-DD
components: components.md
---
```

From then on, every reply that changes or evaluates the UI ends with a report like this:

```text
DIS checklist:
- Tokens, not values: satisfied, composer.rs:120 uses theme::accent and motion::ENTER.
- Anchored input: unverified, no capture tool in this session; the short-window steps were not run.
- Reduced motion: not applicable, no motion changed.
Siblings checked: chrome.rs and selector_panel.rs use the same send button; both still render it unchanged.
Runtime evidence: screenshot of the composer at 900x600 after sending; or "none gathered" and why.
```

## Tools

| Tool | What it does |
| --- | --- |
| [`tools/install.mjs`](tools/install.mjs) | Global installer described above. |
| [`tools/dis-hook.mjs`](tools/dis-hook.mjs) | Claude Code / Codex hook: baseline lint before a UI edit, new findings after it, reply validation at the end of the turn. Blocks up to 3 times per batch of edits, then tells the user the reply is unverified. |
| [`tools/dis-lint.mjs`](tools/dis-lint.mjs) | Static checks that source code can prove: literal colours, durations, spacing and visible text, oversized radii, hand-made menus, dialogs and selects, unused shared components. Covers Svelte, Vue, CSS, React, Rust/GPUI, SwiftUI, Compose and Flutter. |
| [`tools/dis-capture.mjs`](tools/dis-capture.mjs) | Runtime evidence for any UI technology: captures the real window, triggers a key or click, and reports motion (animated, cut or none), overlays touching window edges, visible focus and on-screen stability. Windows only for now. |
| [`tools/dis-reply.mjs`](tools/dis-reply.mjs) | Checks that the final `DIS checklist` is complete and that its evidence exists. Used by the hook. |
| [`tools/dis-overlay-check.js`](tools/dis-overlay-check.js) | Run in a live web page: opens every popup and checks it is inside the viewport and on top. |

Lint an app:

```sh
node tools/dis-lint.mjs --app path/to/app --all
```

Configure it in `<app>/.design-intelligence/lint.json` (every key optional):

```json
{
  "src": "src",
  "globalsCss": "src/app.css",
  "componentsDir": "src/lib/components",
  "ignore": ["routes/voice-*"],
  "allow": { "hex": ["theme.rs"], "motion": [], "copy": [] },
  "rust": { "motionCalls": ["Animation::new"], "textCalls": ["child", "label", "tooltip"] },
  "sideEffects": [".set .mark"]
}
```

A line ending in `dis-lint-ignore` is skipped.

## Tests

```sh
node --test tests/                          # hook, lint, reply and capture analysis
powershell -File tests/capture-scenarios.ps1  # live window capture scenarios (Windows)
```

## Project layout

```text
SKILL.md        workflow: when DIS applies, initialization, report format, tools
rules.md        the design rules checklist
procedure.md    injected by the hook at the first UI edit of a session
global.md       the always-loaded trigger written into agent instructions
install.ps1     Windows wrapper for tools/install.mjs
tools/          installer, hook, linter, capture and reply checks
tests/          node:test suite and capture scenarios
```

## License

[MIT](LICENSE)
