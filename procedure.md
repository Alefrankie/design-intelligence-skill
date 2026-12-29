## DIS procedure for this UI task

This task touches the UI, so DIS applies. The user will not ask for it, and it is not optional.

**When:** any change to user interface code or visible text on any platform (components, views, screens, styles, layout, theme, icons, motion, translation catalogs), and any design question, proposal or review. If you are unsure whether a change touches the UI, treat it as UI.

**Before the first UI edit of the task:**
1. Read `~/.agents/skills/design-intelligence-skill/SKILL.md` and `rules.md` in full. If you cannot read them, say so and do not edit the UI.
2. Find the app's `.design-intelligence/` folder (walk up from the file you are editing). Read `direction.md`, including its confirmed preferences, and `components.md`. They record decisions the user already made: follow them and do not ask again. If the folder does not exist, follow the initialization in SKILL.md.
3. Read the project's own instructions (AGENTS.md, CLAUDE.md) for where its tokens, shared components and texts live.
4. If the app can run, launch a test instance and `shot` the screen you will change with `node ~/.agents/skills/design-intelligence-skill/tools/dis-capture.mjs`: it is the "before".

**Several ways to do it?** Before a new screen or a large change with several reasonable solutions, show them with `tools/dis-options.mjs` and let the user choose, as "Choose before building" in rules.md says. Do not ask for local changes or when the user already described the solution.

**While editing:** colours, type, spacing, radii, motion and visible text come from the project's tokens, shared components and translation catalog, never from literals. Reuse what `components.md` lists instead of making local copies.

**Preferences:** when the user states a design preference or corrects a design, add it to that app's `direction.md` (confirmed preferences section) in the same turn, not to agent memory, so every model sees it.

**Before finishing:** when the app has `.design-intelligence/`, run `node ~/.agents/skills/design-intelligence-skill/tools/dis-lint.mjs --app <app> --all`. Add no new findings, and fix the ones on lines you touched. `shot` the screen again, `compare` both captures with `--expect x,y,w,h` on the area you meant to change, fix what changed outside it and give the user the page it writes. Run `dis-capture` for the affected rules tagged (runtime) or (motion) in rules.md, and cite its manifest; without it those rules are unverified. On the web, run `node ~/.agents/skills/design-intelligence-skill/tools/dis-views.mjs --app <app> --url <local address>` on each changed screen, fix what it numbers and give the user its page. Check the sibling places that share the changed component, token or helper.

**Use it as a user, every time:** before reporting, open the changed screen in the running test instance as one invented user of this app (who, goal, device, what makes them give up), start where they would start and try to reach the goal with the visible controls. Repeat the action, go back, and reload. After each action, also do nothing for a while: what was temporary, such as an offer to undo, must leave on its own. Look at the screenshots. Fix what stops or annoys them and visit again as the same person until they are satisfied. See "A visit after every change" in simulation.md; `tools/dis-persona.mjs` helps on the web.

**Panel of judges:** when Impeccable or another design skill made the change, when the task is a design review, or when the screen is new or redesigned, judge it with DIS first, then follow `~/.agents/skills/design-intelligence-skill/judges.md` to consult `unslop-anything`, `unslop` and the Impeccable detector. They only review. DIS decides what counts, and the report gets a `**Judges:**` line.

**Fix, then report:** whatever those checks find violated, fix in the same turn and re-check; whatever is unverified and you can verify yourself (test instance, `dis-capture`), verify. Do not leave the user a step you could take. End the reply with a DIS report (`### DIS — <N fixed · M open | All good> · <No action needed | Action required>`): under **Fixed**, each rule you corrected with what was wrong, what changed and its `file:line` or capture; under **Needs attention**, only what you could not close, with why. Leave out satisfied and not-applicable rules. Keep the exact rule names from rules.md; finish with `**User visit:**` (who, what they wanted, what happened; if it could not be run, why), `**Siblings checked:**` and `**Runtime evidence:**` (if none, say why).
