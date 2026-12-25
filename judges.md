# Panel of judges

DIS leads the review of an interface. Other design skills support it: each one looks for something DIS does not, and DIS decides what counts.

## When

- After Impeccable, or any other design skill, creates or changes a screen.
- When the user asks for a design review, critique or audit.
- When a screen is new or redesigned.

A small edit to an existing screen (a text, a state, one control) gets the normal DIS workflow without the panel, unless Impeccable made it.

## Order

1. **DIS judges first.** Apply rules.md, the app's `direction.md` and the captures, and write down the findings before opening another judge, so that their lists do not become the review.
2. **Consult each supporting judge that is installed**, on the same screens and captures. They only review: no edits, no new direction, no generated images, no questions to the user, no commands beyond the ones below.

| Judge | Use | What it adds |
| --- | --- | --- |
| `unslop-anything` | Its `review` command on the changed screens | Task path, truth of labels and numbers, states, native fit, generated look |
| `unslop` ([heydamir/unslop](https://github.com/heydamir/unslop), by Damir Sokolovsky) | Only its audit: go through `references/signs.md`, and `references/rtl.md` or `references/cjk.md` when the language needs it. Stop before its direction and passes | Signs of generated UI in surfaces, type, icons, copy, spacing and visuals |
| `impeccable` | On the web, `impeccable detect` on the changed files, plus what its hook reported. Its full `critique` only when the user asks for it | Mechanical design defects. When Impeccable made the design, this is a check, not an independent opinion |

3. **DIS decides.** Check every finding on the screen or in the code before accepting it. When opinions differ, this order settles it:
   1. what the user decided: the request, `direction.md` and its confirmed preferences;
   2. rules.md;
   3. the supporting judges. Two of them agreeing is a reason to look again, not a verdict.
4. **Act on the result.** Fix an accepted finding in the same turn when it breaks a DIS rule, and report it under that rule's name. In a review or critique, report it without editing. A good idea that breaks no rule, or that would change the agreed direction, is offered to the user in one line and not applied.

## In the report

Add one line before **User visit:**, naming who was consulted, what DIS accepted and what it rejected and why:

```markdown
**Judges:** unslop-anything and unslop consulted. Accepted: low contrast in the filter labels (both). Rejected: "remove the uppercase labels", because direction.md asks for them. Impeccable did not run: the app is native.
```

A judge that is not installed or could not run is named with the reason. The panel never holds up the work: DIS completes the review without it.
