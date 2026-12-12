## DIS procedure for this UI task

This task touches the UI, so DIS applies. The user will not ask for it, and it is not optional.

**When:** any change to user interface code or visible text on any platform (components, views, screens, styles, layout, theme, icons, motion, translation catalogs), and any design question, proposal or review. If you are unsure whether a change touches the UI, treat it as UI.

**Before the first UI edit of the task:**
1. Read `~/.agents/skills/design-intelligence-skill/SKILL.md` and `rules.md` in full. If you cannot read them, say so and do not edit the UI.
2. Find the app's `.design-intelligence/` folder (walk up from the file you are editing). Read `direction.md`, including its confirmed preferences, and `components.md`. They record decisions the user already made: follow them and do not ask again. If the folder does not exist, follow the initialization in SKILL.md.
3. Read the project's own instructions (AGENTS.md, CLAUDE.md) for where its tokens, shared components and texts live.

**While editing:** colours, type, spacing, radii, motion and visible text come from the project's tokens, shared components and translation catalog, never from literals. Reuse what `components.md` lists instead of making local copies.

**Preferences:** when the user states a design preference or corrects a design, add it to that app's `direction.md` (confirmed preferences section) in the same turn, not to agent memory, so every model sees it.

**Before finishing:** when the app has `.design-intelligence/`, run `node ~/.agents/skills/design-intelligence-skill/tools/dis-lint.mjs --app <app> --all`. Add no new findings, and fix the ones on lines you touched. Launch the app and run `node ~/.agents/skills/design-intelligence-skill/tools/dis-capture.mjs` for the affected rules tagged (runtime) or (motion) in rules.md, and cite its manifest; without it those rules are unverified. Check the sibling places that share the changed component, token or helper. End the reply with a scannable DIS report (`### DIS — <summary> · <No action needed | Action required>`): put any violated or unverified rules first under **Needs attention** (with their status and next step), then **Satisfied** (one short sentence per affected rule with `file:line` or capture in parentheses at the end), then **Not applicable** (with the reason), keeping the exact rule names from rules.md and always including Tokens, not values and Complete language; finish with `**Siblings checked:**` and `**Runtime evidence:**`.
