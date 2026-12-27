# Design Intelligence (DIS)

Always-on design rules for AI coding agents that edit user interfaces.

You ask for a change as usual. The agent follows the art direction you approved, reuses the colours and components your app already has, looks at the result in the running app, and fixes what it finds before it answers. You do not have to ask for good design each time.

![A page that compares a list of orders before and after a change: it frames the new notice and the new status, and says that the rest only moved about 78 px lower.](docs/before-after.png)

*One of the things you get: what changed on a screen, told apart from what only moved.*

It works with Claude Code, Codex and Gemini/Antigravity, on any platform (web, Rust/GPUI, SwiftUI, Jetpack Compose, Flutter, WinUI…), and stays out of the way for backend, data and tooling work.

[Install](#install) · [Using it in an app](#using-it-in-an-app) · [User simulation](#user-simulation) · [Pages you can ask for](#pages-you-can-ask-for) · [Checking every commit](#checking-every-commit) · [Tools](#tools) · [How it works](#how-it-works)

## Requirements

- [Node.js](https://nodejs.org) 26 or later, on `PATH`. No npm packages are needed.
- [Git](https://git-scm.com).
- At least one agent that has been run once on this machine, so its config folder exists: [Claude Code](https://docs.claude.com/en/docs/claude-code) (`~/.claude`), [Codex CLI](https://github.com/openai/codex) (`~/.codex`) or [Gemini CLI](https://github.com/google-gemini/gemini-cli) / Antigravity (`~/.gemini`).

## Install

Clone the repo into `~/.agents/skills/design-intelligence-skill` and run the installer. The hooks run from the clone, so keep it in that folder.

**macOS / Linux**

```sh
git clone https://github.com/Alefrankie/design-intelligence-skill.git ~/.agents/skills/design-intelligence-skill
~/.agents/skills/design-intelligence-skill/install.sh
```

**Windows (PowerShell)**

```powershell
git clone https://github.com/Alefrankie/design-intelligence-skill.git "$HOME\.agents\skills\design-intelligence-skill"
powershell -ExecutionPolicy Bypass -File "$HOME\.agents\skills\design-intelligence-skill\install.ps1"
```

Then **restart your agents** so they load the new instructions and hooks. If you use Codex, open `/hooks` once and trust the DIS hooks: Codex does not run a new hook until you do.

The installer prints one line per file it touched (`linked`, `created`, `updated`, `ok`). It finds every agent on the machine and, for each one:

1. links the skill into `~/.agents/skills` and each Claude Code profile's `skills` folder;
2. adds `global.md`, between `<!-- design-intelligence:global -->` markers, to the user-level instructions of
   - Claude Code: `~/.claude/CLAUDE.md` and `$CLAUDE_CONFIG_DIR/CLAUDE.md`
   - Codex: `~/.codex/AGENTS.md` and `$CODEX_HOME/AGENTS.md` (or a non-empty `AGENTS.override.md`)
   - Gemini CLI / Antigravity: `~/.gemini/GEMINI.md`
3. registers `tools/dis-hook.mjs` in every Claude Code `settings.json` and Codex `hooks.json`.

Your existing instructions, settings and hooks are kept; only the DIS block and the DIS hook entries are added.

### Check, update and uninstall

The commands below use the macOS/Linux script; on Windows run the install command with `-Check` or `-Uninstall` at the end instead.

```sh
cd ~/.agents/skills/design-intelligence-skill

./install.sh --check            # report what is missing or outdated, without writing anything
git pull && ./install.sh        # update to the latest version
./install.sh --uninstall        # remove the links, instruction blocks and hooks DIS added
```

Running the installer again is always safe: it only changes what is missing or outdated. Run it again after installing a new agent, adding a profile, or moving the clone. After `--uninstall`, delete the clone folder if you no longer want it.

### Several accounts or profiles

If a tool gives each agent account its own config folder, list those folders in `~/.agents/dis-profiles.json` (`*` matches one path segment, `~` is your home folder) and run the installer again:

```json
{ "claude": ["~/path/to/accounts/claude/*"], "codex": ["~/path/to/accounts/codex/*"] }
```

### Troubleshooting

| Message | What to do |
| --- | --- |
| `DIS needs Node.js 26 or later` | Install or switch to Node.js 26+ (`node --version`) and run the installer again. |
| `running scripts is disabled on this system` | Windows blocks scripts by default. Use the install command above as written: `-ExecutionPolicy Bypass` allows this one run and changes no setting. |
| `No agent configuration found` | Run Claude Code, Codex or Gemini CLI once, then run the installer again. |
| `conflict … is another installation` | Another copy of DIS is linked there. Remove that copy (or run its own `--uninstall`) and install again. |
| `… is not valid JSON` | That `settings.json` or `hooks.json` has a syntax error. Fix it, then run the installer again. |
| The agent ignores DIS | Restart the agent; in Codex, trust the hooks in `/hooks`. Then check `./install.sh --check`. |
| Hooks fail with `node: command not found` | The agent cannot see your Node.js, which is common on macOS when Node comes from nvm and the agent is a desktop app. Start the agent from a terminal, or install Node.js system-wide (the nodejs.org installer or `brew install node`). |
| macOS capture returns a blank image or `screencapture failed` | Give the app that runs the agent (Terminal, iTerm, VS Code…) the Screen Recording permission in System Settings › Privacy & Security, then restart that app. |

## Using it in an app

Ask your agent for any change to the interface, in your own words. The first time it works on an app without a direction record, DIS asks it to establish one: summarize the existing visual system or present alternatives, let you choose, and save the result to `.design-intelligence/direction.md`:

```yaml
---
decision: docs/decisions/DR-0012-visual-direction.md   # accepted decision record: id or path
accepted: 2026-01-31                                    # YYYY-MM-DD
components: components.md
---
```

From then on, the agent fixes what DIS finds before it replies, and every reply that changes or evaluates the UI ends with a report of what it fixed and of anything it could not close itself:

```markdown
### DIS — 2 fixed · 1 open · Action required

**Fixed**
- **Tokens, not values (fixed):** the send button used a literal amber; it now uses `theme::accent` (`composer.rs:120`).
- **Complete language (fixed):** the new tooltip was hard-coded; it now comes from the translation catalog (`composer.rs:134`).

**Needs attention**
- **Anchored input (unverified):** the short-window steps need a phone build, which cannot run on this machine → *run them on a device*.

**User visit:** Rosa, 61, large text, wanted to resend a failed message. She found Retry at the first look and it was sent.
```

## User simulation

Ask your agent something like *"simulate several users of this app and tell me what annoys them"*. It follows [`simulation.md`](simulation.md): it invents six to ten people from the app's audience, uses a test copy of the app as each of them in a real browser, and writes a report with what happened, screenshots, measurements and who would come back. After you change something, ask it to repeat the simulation to compare.

You do not have to ask for the small version: after every UI change, DIS uses the result once as one of the app's users, and the report says what happened to them (`User visit`). Someone whose problem cannot be fixed at once waits in `.design-intelligence/people/`; after the fix they try again, and once satisfied they are removed and someone new takes their place.

It needs Playwright in the app.

## Pages you can ask for

Each one is a single page, in English or Spanish, that your agent writes when you ask for it in your own words. The first two it also uses on its own.

| Ask for | You get | Tool |
| --- | --- | --- |
| *"Show me this screen in all its versions"* | The screen on a phone, in the other theme, with text at 200%, at 320 px, with longer texts and on a desktop, with what goes off the screen, is cut or is hard to read marked on it. | [`dis-views`](tools/dis-views.mjs) |
| *"Show me options before you build it"* | Two to four solutions drawn with your app's colours, with what is for and against each. You choose on the page and paste the answer in the chat, and the decision is kept so nobody asks again. | [`dis-options`](tools/dis-options.mjs) |
| *"Tidy up the colours"* | The colours written by hand, grouped by how similar they look. You mark on the page which groups become a named colour, copy the answer and paste it in the chat; only then is the code changed. | [`dis-palette`](tools/dis-palette.mjs) |
| *"Show me the design of the app"* | The direction, colours, type and shared components on one page, read from the code. | [`dis-guide`](tools/dis-guide.mjs) |
| *"Is the design getting better or worse?"* | How the design findings changed over the last weeks of git history, next to how much the app grew. | [`dis-trend`](tools/dis-trend.mjs) |
| *"How is this app doing?"* | What is agreed, how tidy the code is, whether your agents have DIS, one next step and links to all these pages. | [`dis-status`](tools/dis-status.mjs) |

Pages and captures are kept in `.design-intelligence/evidence/`, outside git. Captures, with the *before and after* and *all its versions* pages, are removed when they are more than 30 days old and a new one is saved; the other pages stay.

`dis-options`, `dis-trend` and `dis-status` work with any technology; the other three are for web apps. `dis-views`, and the drawings of components in `dis-guide`, need Playwright in the app and the app running on your machine. They never open a live site.

## Checking every commit

The hook only sees what Claude Code and Codex edit. To check every commit of a repository, by hand or from any tool, run this inside it:

```sh
node ~/.agents/skills/design-intelligence-skill/tools/dis-check.mjs --install     # --uninstall removes it
```

A commit that adds findings stops and says how to fix them. The findings the app already had do not count, even when they move to another file or come from the other branch in a merge, and `git commit --no-verify` skips the check once. Only apps with a `.design-intelligence/direction.md` are checked. If the repository already manages its hooks (Husky, Lefthook…), nothing is changed and you get the line to add.

In GitHub Actions, each finding appears next to its line in the pull request:

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  design:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 26
      - run: git clone --depth 1 https://github.com/Alefrankie/design-intelligence-skill.git "$RUNNER_TEMP/dis"
      - run: node "$RUNNER_TEMP/dis/tools/dis-check.mjs" --base "origin/$GITHUB_BASE_REF"
```

## Tools

| Tool | What it does |
| --- | --- |
| [`tools/install.mjs`](tools/install.mjs) | The installer behind `install.sh` and `install.ps1`: `--check`, `--uninstall`. |
| [`tools/dis-hook.mjs`](tools/dis-hook.mjs) | Claude Code / Codex hook: baseline lint before a UI edit, new findings after it, reply validation at the end of the turn. Blocks up to 3 times per batch of edits, then tells the user the reply is unverified. |
| [`tools/dis-init.mjs`](tools/dis-init.mjs) | Reads an app that DIS does not know yet and drafts its design record: colours, type, themes, patterns and most used components, with the questions left to decide. Nothing counts until you accept it. |
| [`tools/dis-lint.mjs`](tools/dis-lint.mjs) | Static checks that source code can prove: literal colours, durations, spacing and visible text, oversized radii, values inside Tailwind classes such as `bg-[#fafafa]`, hand-made menus, dialogs and selects, unused shared components. Covers Svelte, Vue, Astro, HTML, CSS (Sass and Less too), React, Rust/GPUI, SwiftUI, Compose and Flutter. Says which of the app's tokens to use instead of a loose value. |
| [`tools/dis-capture.mjs`](tools/dis-capture.mjs) | Runtime evidence for any UI technology: captures the real window, triggers a key or click, and reports motion (animated, cut or none, ignoring what already moved on its own), overlays touching window edges, visible focus and on-screen stability. `compare` turns two captures into a page that frames what changed, tells it from what only moved, and warns about changes outside the intended area. See [Platform support](#platform-support). |
| [`tools/dis-reply.mjs`](tools/dis-reply.mjs) | Checks that the final DIS report lists what is still open and that its evidence exists. Used by the hook. |
| [`tools/dis-check.mjs`](tools/dis-check.mjs) | Before a commit or in a pull request: only the findings that change adds, whoever wrote it. See [Checking every commit](#checking-every-commit). |
| [`tools/dis-people.mjs`](tools/dis-people.mjs) | The simulated people an app has not satisfied yet: repeats their visit after a fix, compares it with the first one, and removes them once they are happy. |
| [`tools/dis-overlay-check.js`](tools/dis-overlay-check.js) | Run in a live web page: opens every popup and checks it is inside the viewport and on top. |

Agents run these tools themselves when DIS applies. To lint an app by hand:

```sh
node ~/.agents/skills/design-intelligence-skill/tools/dis-lint.mjs --app path/to/app --all
```

A loose colour, corner, duration or space comes with the token to use, for example `#f59e0a → var(--accent), the closest`.

To draft the design record of an app that has none, in English or Spanish:

```sh
node ~/.agents/skills/design-intelligence-skill/tools/dis-init.mjs --app path/to/app --lang en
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

In web markup, React and styles it asks for the catalog or a spacing token only when the app has them: a translation library or folder (`i18n`, `locales`, `messages`…), or `--space-*` tokens in `globalsCss`. A line ending in `dis-lint-ignore` is skipped.

## How it works

- **A tiny always-loaded trigger.** Only [`global.md`](global.md) (about 90 words) is added to each agent's user-level instructions. It tells the agent to apply DIS to UI work and to ignore it otherwise.
- **The full procedure loads on demand.** [`SKILL.md`](SKILL.md) (workflow), [`rules.md`](rules.md) (the checklist) and [`procedure.md`](procedure.md) are read only when a task touches the UI. The hook injects the procedure at the first UI edit of a session.
- **Per-app direction.** Each app keeps a `.design-intelligence/` folder with `direction.md` (the accepted art direction and the preferences you confirmed in conversation) and `components.md` (the shared components to reuse). Agents follow it instead of asking again.
- **DIS judges, others support.** When Impeccable or another design skill makes a screen, DIS reviews it first and then consults `unslop-anything`, [`unslop`](https://github.com/heydamir/unslop) by Damir Sokolovsky and the Impeccable detector, if installed. DIS decides which findings count ([`judges.md`](judges.md)).
- **Mechanical enforcement.** A Claude Code / Codex hook lints every UI edit against a baseline, reports only the findings the edit introduced, and, at the end of the turn, validates that the reply ends with a DIS report of what was fixed and what is still open, backed by real evidence (`file:line` references that exist, runtime captures from this session, sibling files accounted for).

The [rules](rules.md) cover design judgment, process, system consistency and tokens, copy, accessibility (contrast, keyboard, names, target size, text scaling), platform conventions and locale formats, layout, navigation, loading, empty and error states, motion, overlays and menus, lists and trees, forms, and how to verify each of them in the running app.

## Platform support

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Install, rules, hook, lint | ✓ | ✓ | ✓ |
| Runtime capture: `shot` (window screenshot) | ✓ | ✓ needs the Screen Recording permission | – |
| Runtime capture: `frames` (motion, focus, stability) | ✓ | – | – |
| Before and after: `compare` (two captures or PNGs) | ✓ | ✓ | ✓ |

Where a capture is not available, the rules that need it are reported as unverified instead of being claimed.

## Tests

```sh
node --test tests/                            # installer, hook, lint, drafts, commit check, reply and capture analysis
powershell -File tests/capture-scenarios.ps1  # live window capture scenarios (Windows)
node tests/overlay-scenarios.mjs --app <dir>  # popup check in a browser (an app with Playwright)
node tests/persona-scenarios.mjs --app <dir>  # user simulation helpers in a browser (an app with Playwright)
node tests/views-scenarios.mjs --app <dir>    # every version of a screen, and components drawn, in a browser (an app with Playwright)
```

## Project layout

```text
SKILL.md        workflow: when DIS applies, initialization, report format, tools
rules.md        the design rules checklist
judges.md       how DIS leads a design review and consults the other design skills
simulation.md   how to simulate users of an app and report why they would leave
procedure.md    injected by the hook at the first UI edit of a session
global.md       the always-loaded trigger written into agent instructions
install.sh      installer for macOS / Linux (wraps tools/install.mjs)
install.ps1     installer for Windows (wraps tools/install.mjs)
tools/          installer, hook, linter, design record drafts, commit check, capture (capture-win.ps1, capture-mac.js) and comparison, simulation helpers and reply checks
templates/      report of a user simulation
docs/           the picture in this README
tests/          node:test suite and capture scenarios
```

## License

[MIT](LICENSE)
