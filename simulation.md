# User simulation

Several invented people use the real app, each with their own goal, device and patience, and you report what tires them and why they would leave. It finds problems a rule checklist cannot see: an empty first day, a search that finds nothing, a link that ends in a login wall. It does not measure how many people have them, and it does not replace real users.

There are two sizes. **A visit** by one person follows every UI change, without being asked. **A full simulation**, sections 1 to 5, runs when the user asks to simulate users, or asks what annoys people, why they leave or whether the app feels welcoming, and when a main flow is reviewed or redesigned.

## A visit after every change

The [Three walkthroughs](rules.md#design-judgment) rule is thinking; this is doing.

1. Choose the person the change matters most to, of the right account type: name, situation, goal in their words, device, what makes them give up. Vary them from one change to the next.
2. Open the running test instance as in section 1. Start where they would start, not on the changed screen, and use only the visible controls.
3. Try to reach the goal. Then do what real people do: tap twice, change their mind, go back, reload, return to the tab, and check that what they did is still there. Also stop and touch nothing for a while: a notice that was only about the last action must leave on its own.
4. Look at each screenshot and ask what they would think at that moment. Fix what stops or annoys them, and let the same person visit again, from zero, until they are satisfied. Then someone new, with another goal, takes their place. Stop when a newcomer is satisfied at the first try, or after three newcomers.
5. Report it in one or two sentences as `**User visit:**`: who, what they wanted, what happened. If the app could not be run, say why; never describe a visit that did not happen.

A native app is visited with its own capture and input tools. A change with nothing to use, such as one corrected word, needs only the screen where it shows.

## People who are not satisfied yet

A person is worth keeping only while something is still wrong for them. One whose problem you fix in the same turn is never saved. When you cannot fix it now, save their visit in the app, as `.design-intelligence/people/<name>.mjs`, with who they are, their goal, what annoyed them and the steps (`node tools/dis-people.mjs --help` shows the format). Use only invented data.

1. Before inventing anyone, see who is waiting: `node tools/dis-people.mjs --app <appDir>`.
2. Fix what annoyed them, and repeat their visit from zero: `visit <name> --base <local address>`. It compares taps and other numbers with the first visit.
3. Look at the screenshots. Reaching the goal is not enough: ask whether they would be satisfied. If not, fix that too and repeat.
4. Satisfied: `happy <name>` removes them and everything saved about them. Someone new, with another goal, takes their place.

## 1. Prepare an app you can break

- Read the product context (`PRODUCT.md`, README, `direction.md`) for who the app is for and what it promises.
- Start a separate instance with its own port, a **copy** of the test database, and its own folders for uploads and outgoing email. Never use production, the user's running instance or their account.
- Keep scripts, sessions and screenshots in a temporary folder outside the repository.
- Use fake contact details (`name@example.com`) and disable anything that reaches the outside: email, push, payments.

## 2. Choose the people

Six to ten, drawn from the product's audience. Cover, between them:

- someone new with nobody to follow, and someone returning whose account is already full;
- someone in a hurry, and someone who only browses;
- someone who creates, and comes back the next day to see what happened;
- someone who arrives from a shared link without an account;
- someone with 200% text, a small phone or an assistive setting;
- someone with a hard constraint, such as an allergy, a language or a slow connection;
- every account type, the main languages, light and dark, phone and desktop.

Give each one a line: name, age, situation, **goal in their words**, device, and what makes them give up. Change details that do not matter to avoid caricatures: age, origin or disability explains a need, never a lack of ability.

## 3. Use the app as each of them

- Write one script per person with [`tools/dis-persona.mjs`](tools/dis-persona.mjs). Start where that person starts: the sign-up page, a link, a notification. Do not jump to an address they could not know.
- Give the ones who need it `largeText: true` (200% text on every page; `done` says how much text did not grow because it is sized in px) or `slow: true` (poor mobile connection and slow processor), and look at what they see while they wait.
- Go through the visible controls. When something needs two attempts, note it: it is a finding.
- Take a screenshot at every moment they would judge the app, and look at the screenshots. Do not report from the page's text alone.
- **Measure what they feel:** how much of the first useful content shows without scrolling, how many screens down their own post is, how many results a search gives, taps to finish, notifications after a day, milliseconds until a page loads (`go` returns them).
- Read what `done()` returns: errors, failed requests, links that left the test app (blocked), and data sent outside this machine, which means the test copy is still connected to something real.
- For the second and third day, move the dates in the copied database, then open the app again with the same session.
- Let each person try to reach their goal and stop where they would really stop. Note what they liked too.
- When something fails, repeat it once and rule out your own script before calling it a defect.

## 4. Report

Fill in [`templates/simulation-report.html`](templates/simulation-report.html), in the user's language, or use the project's own document format with the same parts:

1. **One sentence** with the main finding, and how many would come back.
2. **What is real and what is not:** the people and their quotes are invented; what happens to them was done and measured in the app, with the date.
3. **The main reasons to leave**, at most five, ordered by how many people they push out, each with its number.
4. **A table:** person, comes back (yes, maybe, no), came for, left because.
5. **One block per person:** a quote, what happened in order, what they liked, and one screenshot.
6. **What would make them stay:** a table of changes in order, how each would be noticed, and who it helps. Say which ones contradict a recorded decision.

Never present an invented quote, or a percentage of invented people, as research. Keep real names, emails and private data out of the report.

## 5. Repeat after the changes

Run the **same people with the same scripts** on the new version, and compare the same measurements side by side: before, now, and whether the verdict changes. Be strict: a person moves from "no" to "maybe" only if the thing that made them leave is gone. Say what did not improve and what got worse. Fix the defects this second round finds in the changes you made, and measure again. Whoever is satisfied leaves, and someone new with another goal takes their place; whoever is not, and cannot be fixed now, is saved among the [people who are not satisfied yet](#people-who-are-not-satisfied-yet).

At the end, stop the instance you started and delete only the temporary files you created.
