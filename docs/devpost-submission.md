# Ripple: Codegeist 2026 submission text

Copy each section into the matching Devpost field. Replace every `[[...]]` placeholder before you submit.

---

## 1. Tagline

Ripple tells your team when another team's Jira work changes in a way that threatens your plan, even before anyone links the tickets or writes them.

Shorter alternatives:

- Dependency alerts for Jira that work before the links exist, and only fire when your date or scope is at risk.
- Know when upstream work slips, stalls or changes what you need, before it's too late to adjust.

---

## 2. About the project

## Inspiration

The idea came from a delivery PM I work with. Their client programs span several Jira projects, with different teams on each board. In one program, the upstream team's work was still in discovery: the epic existed, but nobody had written the tickets. The PM's plan depended on that work, and the only way to keep track of it was to keep asking.

They asked for something that would "connect the dots across teams", so that nobody had to report every downstream impact by hand.

I looked at what already exists. Jira links, watchers, Jira Plans and every dependency app I found on the Marketplace start from an explicit "is blocked by" link. In the PM's case there was nothing to link yet. Watching tickets doesn't help either: you get every change, and you have to decide yourself whether each one matters to you.

So Ripple does three things the link-based tools don't:

1. **It follows work before it's linked, or before it has tickets.** You can follow an epic with no children yet, or a JQL filter. New work items that join the scope are picked up automatically.
2. **It judges whether a change matters to you.** You write one sentence about what you need from the other team. A Rovo agent reads each upstream comment or description change against that sentence.
3. **It filters by slack.** A slipped date only matters if it threatens your need-by date.

## What it does

- **Follow upstream work** from the Ripple panel on any work item. The upstream work can be a work item, an epic and everything under it, or a JQL filter. You give a need-by date and say what you need in one sentence.
- **Field-based risk alerts, without AI.** Ripple raises an alert when upstream work is blocked, when it slips past your slack, when it goes stale, when it is still unscheduled close to your need-by date, and when it is delivered.
- **AI impact alerts, through Rovo.** When someone comments "Switching the export to fixed-width", Ripple's agent compares that with "final export file format" and returns `high`, `medium` or `none`, with a one-sentence reason and the exact quote. A comment like "Moved standup to 10am" raises nothing.
- **Alerts where the work is.** The downstream panel shows status, forecast, slack and alert history. Status changes and high-impact verdicts also post a comment that @mentions the dependency's owner. Each alert has 👍/👎 buttons for feedback.
- **"Depends on this item" on upstream work.** The upstream team sees who depends on them, and the slack each one has, at the moment they change a date. They don't have to set anything up.
- **Related-work suggestions.** Ripple finds likely upstream work in other projects from shared keywords, labels and mentions, and shows the reason for each suggestion. **Follow (blocked by)** or **Follow (relates to)** creates a real Jira issue link and starts following the item. Suggestions marked **Not related** stay hidden.
- **The Ripple Rovo agent.** It answers "What's at risk for Northwind?", "What changed upstream this week?" and "Who depends on FUL-14?", and it can create dependencies from chat once you confirm.
- **An MCP server.** The same read-only tools are available to Claude, IDEs and other agents through `rovo:mcp`.

## How the risk math works

Ripple forecasts each upstream work item $i$ from the fields teams already keep:

$$
f(i) =
\begin{cases}
\text{due date of } i & \text{if set} \\
\text{end of } i\text{'s current sprint} & \text{else, if it is in a sprint} \\
\text{release date of } i\text{'s fix version} & \text{else, if it has one} \\
\text{unknown} & \text{otherwise}
\end{cases}
$$

For an epic or JQL scope $S$, the forecast is the latest date among its open work items, $F(S) = \max_{i \in S,\ i \text{ open}} f(i)$. Slack, in days, is

$$
\text{slack} = d_{\text{need}} - F(S)
$$

The status is the first rule that matches. The thresholds can be set per site and default to $\theta_{\text{slack}} = 5$, $\theta_{\text{stale}} = 7$ and $\theta_{\text{sched}} = 21$ days:

$$
\text{status} =
\begin{cases}
\text{done} & \text{everything in } S \text{ is done} \\
\text{late} & \text{slack} < 0 \\
\text{at risk} & \text{blocked, or slack} < \theta_{\text{slack}}\text{, or stale, or unscheduled with} \le \theta_{\text{sched}} \text{ days left} \\
\text{unknown} & F(S) \text{ unknown and} > \theta_{\text{sched}} \text{ days left} \\
\text{on track} & \text{otherwise}
\end{cases}
$$

Ripple alerts only when the status changes, or when slack falls by at least $\theta_{\text{slack}}$ days with the status unchanged. A repeat of the same alert within 24 hours is suppressed. For example, if the need-by date is Jan 30 and the upstream spec moves to Feb 10, then $\text{slack} = -11$, the status becomes **late**, and the owner gets an @mention: "11 days after your need-by".

## How I built it

Ripple is a Forge app in TypeScript on the Node 24 runtime, with a UI Kit front end. Everything except one optional Jira Automation rule installs from the manifest:

- **Product event triggers** (work item created, updated and commented, with `ignoreSelf`) match each change against followed scopes, recompute forecast, slack and status, and decide whether to alert.
- A **daily scheduled trigger** finds stale and unscheduled work and re-syncs JQL scopes.
- **Forge KVS custom entities** with indexes store dependencies, scope memberships, alerts and dismissals. A Forge secret protects the web trigger.
- A **`jira:entityProperty`** module makes a `rippleFollowed` issue property searchable in JQL, so the Automation rule only runs for followed work and only spends Rovo credits there.
- **Two Rovo agents** share six actions. **Ripple** is for chat. **Ripple impact check** has no actions and is used only by the Automation rule.
- **`rovo:mcp`** exposes the four read-only actions as MCP tools.

The AI path looks like this:

```
Comment or description change on followed upstream work
  → Jira Automation rule (JQL condition: rippleFollowed = true)
      1. GET  Ripple web trigger → who depends on this, and what each needs
      2. Use Rovo agent "Ripple impact check" → JSON verdicts
      3. POST Ripple web trigger (secret header) → validate → store alert → @mention
```

The code follows a ports-and-adapters design. `src/domain` is pure logic with no Forge imports. `src/services` works against two interfaces, `JiraPort` and `StorePort`. `src/infra` holds the Forge adapters. That let me unit-test the risk engine, the alert rules and the verdict parser offline, and run the whole demo story end to end against in-memory fakes. There are 65 tests.

For judges and new users, a **Load sample program** button on the admin page creates a small demo in any two projects you choose and shows a test script with the real keys. Nothing is hardcoded to a project key or field ID.

## Challenges I ran into

- **Forge can't call a Rovo agent in the background.** There is no supported API for it yet. The only way to run an agent without a user is the "Use Rovo agent" action in Jira Automation. So the agent runs inside a rule, and its verdict comes back to Ripple through "Send web request" to a Forge web trigger.
- **Forge apps can't create Automation rules.** I didn't want judges or admins to build a 7-step rule by hand. I captured a working rule export as a template, and the admin page fills in the site's web trigger URL, secret, cloud ID and app IDs when an admin downloads it. Rovo gives each site's agent its own IDs, and an app can't look them up, so the admin picks the agent once after importing. Setup is now: **Download rule → Import → Pick the agent → Turn on**.
- **Agents started by Automation are limited.** They can only call `GET` actions, and an agent that calls an action from a rule can end with no reply at all. My fix was to have the rule fetch everything first and hand it to a second agent that has no actions, so it judges from the prompt alone.
- **A misleading empty body.** For a while every verdict arrived empty, and I blamed the agent. The real cause was that "Send web request" defaults to an *Empty* body; it has to be set to custom data containing `{{agentResponse}}`. The admin page now warns about it.
- **Permissions.** A comment on the downstream work item can be read by people who can't see the upstream project. So alert comments carry only the upstream key and the type of change. The panel loads details such as quotes, dates and reasons as the viewer, and shows "Restricted" for work they can't browse.
- **Noise.** An alert app that fires on every change gets muted. Alerting only on status changes and real slack drops, with deduplication, is what keeps Ripple quieter than watching tickets.
- **Trusting the model.** The web trigger checks the secret, parses the JSON defensively, and drops any verdict for a work item that isn't a real dependent of the changed item.

## What I learned

- Platform limits shape the architecture more than the feature list does. Half of the design came from finding out early what Rovo inside Automation can and can't do.
- In an alerting product, the filter is the product. The signals (dates, statuses, comments) are easy to get. Deciding which ones a specific team should hear about is the hard part.
- Treat LLM output as untrusted input: give it a schema, validate it, and check it against your own data.
- Keeping Forge behind small interfaces made a serverless app testable offline and much faster to change.

## What's next

Confluence discovery pages as an upstream scope, Teamwork Graph signals for related-work suggestions, a program-wide risk page, learning from 👍/👎 feedback, and digests by email or Slack.

---

## 3. Built with

forge, atlassian-forge, jira, jira-cloud, jira-software, rovo, rovo-agents, rovo-actions, rovo-mcp, model-context-protocol, jira-automation, forge-ui-kit, forge-kvs, forge-custom-entities, forge-web-triggers, forge-product-events, forge-scheduled-triggers, jira-rest-api, jql, typescript, react, node.js, vitest, claude-code

---

## 4. Testing instructions

**Installation link:** [[INSTALL LINK]]

No credentials are needed. Ripple runs entirely in your own Jira site and makes no calls to services outside Atlassian.

### What you need

- A Jira Cloud site where you are a site admin. A free developer site works: <https://go.atlassian.com/cloud-dev>.
- **Rovo enabled on the site**, for the agent, the AI impact verdicts and MCP. Field-based alerts (late, at risk, stale, unscheduled, delivered) work without Rovo.
- **Two Jira projects** you can create work items in. They stand for two teams. The upstream project needs the **Epic** and **Task** (or Story) work types, which every standard Jira template has.

### Step 1: Install (about 1 minute)

1. Open the installation link, choose your site and select **Jira**.
2. Approve the permissions: read and write Jira work, read users, and app storage.

Everything installs automatically: triggers, panels, the admin page, both Rovo agents and the MCP server.

### Step 2: Load the sample program (about 1 minute)

1. Go to **Jira settings (⚙) → Apps → Ripple** (in the left sidebar).
2. Scroll to **Load sample program**. Choose a downstream project and a different upstream project, and click the button.
3. Ripple creates an upstream epic with two tasks (one of them is **Define export file spec**), plus a downstream task, **Build statement export parser**. It also creates the dependency between them: the need-by date is 30 days from today, and the need is "Final export file format: fields and encoding".
4. The page shows a test script with the real work item keys. The steps below follow it.

> Jira delivers product events to apps within about 3 minutes. If an alert hasn't appeared yet, wait a moment and click **Refresh** in the Ripple panel.

### Step 3: See field-based alerts (no AI, no setup)

1. Open the downstream task and open the **Ripple** panel (the Ripple icon under the summary, or **Apps → Ripple**). It shows the dependency on the upstream epic with its forecast, slack and status.
2. Open **Define export file spec** and set its **Due date** to the date the script gives (need-by + 11 days).
3. Within about 3 minutes, the downstream task gets a comment that @mentions you, and its panel shows the dependency as **late: 11 days after your need-by**.
4. On **Define export file spec**, the Ripple panel's **Depends on this item** section lists the downstream task and its slack. This is the upstream team's view.

### Step 4: See an AI impact check without connecting anything

1. Add this comment to **Define export file spec**: `Heads up: switching the export to fixed-width.`
2. The downstream panel shows a **possible impact** under recent upstream changes. Click **Ask Ripple to check**: the Ripple agent opens in Rovo chat with the change filled in and says how much it matters to the stated need.

### Step 5 (optional, about 5 minutes): Connect background AI impact detection

Forge apps can't create Jira Automation rules, so Ripple gives you a ready-made one to import.

1. On the Ripple admin page, in the **AI impact detection (Rovo)** section, click **Download rule**. Ripple fills in your site's details.
2. Go to **Global automation** (click **Open Global automation** on the Ripple page). Choose **⋯ → Import rules** and pick the downloaded file. If Jira asks whether to import the rule owner, either answer works.
3. Open the imported rule. The **Use Rovo agent** step says the agent is no longer available. That's expected: Rovo gives the agent a different ID on each site. Choose **Ripple impact check** as the agent again, and re-authenticate the Rovo connection. Save the rule and turn it on (imported rules start off).
4. Comment again on **Define export file spec**, for example `We're dropping the encoding field from the export.` Within a few minutes the downstream task gets a **high impact** alert with a one-sentence reason and the quote, plus an @mention comment. The admin page shows **Connected**.
5. Now comment something unrelated, like `Moved standup to 10am`. No alert is raised.

If the import fails, click **Set it up by hand instead** on the same page. It lists the three rule steps with every value ready to copy.

### Step 6: Ask the Ripple agent

Open Rovo chat, choose the **Ripple** agent (or click **Ask Ripple** in the panel), and try:

- "What's at risk for Northwind (sample)?"
- "What changed upstream this week?"
- "Who depends on [the spec's key]?"

### Step 7: Try it on your own work

On any work item, open the Ripple panel and click **Follow upstream work**. Follow a work item, an epic (even one with no children yet) or a JQL filter, set a need-by date and write one sentence about what you need. Under **Related work in other projects**, Ripple suggests likely upstream items with its reasons. **Follow (blocked by)** or **Follow (relates to)** creates a real Jira link and the dependency; **Not related** hides the suggestion for good.

Alert thresholds (slack warning, stale days, unscheduled window) can be changed on the admin page.

### Step 8 (optional): MCP

External MCP clients are off by default. A site admin turns them on in **Atlassian Administration → Apps → Sites → your site → Connected apps → Ripple**. The endpoint is `https://mcp.atlassian.com/forge/[[APP ID]]` and uses OAuth 2.1. It offers four read-only tools: `get-dependents`, `get-risk`, `get-upstream-changes` and `find-related`. Rovo agents can use the same tools without this switch.

---

## 5. How Ripple meets the main technology requirement

Ripple is built entirely on **Atlassian Forge**. It runs on the Forge Node 24 runtime, stores all its data in Forge storage, and makes no calls outside Atlassian. It integrates with **Jira** and **Rovo**.

**Forge platform**

| Capability | What it does in Ripple |
|---|---|
| Product event `trigger` (`avi:jira:created:issue`, `updated:issue`, `commented:issue`, with `ignoreSelf`) | Detects changes to followed upstream work and runs the risk engine, scope adoption and keyword matching |
| `scheduledTrigger` (daily) | Finds stale and unscheduled work, and re-syncs JQL scopes |
| `webtrigger` | Receives verdicts from the Rovo agent run by Jira Automation, serves the dependents list to the rule, and serves the importable rule file |
| Forge KVS custom entities, with indexes | Store dependencies, scope memberships, alerts, feedback and dismissals |
| Forge KVS secrets | Hold the web trigger secret and one-time download tokens |
| UI Kit (`render: native`) | The issue panel and the admin page |
| `@forge/bridge` `rovo.open` | Opens the Ripple agent from the panel with a prompt filled in |

**Jira**

| Capability | What it does in Ripple |
|---|---|
| `jira:issuePanel` | One panel for both views: what this item depends on, and who depends on it |
| `jira:adminPage` | AI connect step, alert thresholds and the sample-program loader |
| `jira:entityProperty` | Makes Ripple's `followed` issue property searchable in JQL as `rippleFollowed` |
| Jira REST API v3 (as the user for UI, as the app for triggers) | Reads work items, sprints, versions and links; runs JQL; posts @mention comments; creates issue links; creates the sample work items |
| Jira Automation | Runs the Ripple impact check agent on comment and description changes to followed work |

**Rovo**

| Capability | What it does in Ripple |
|---|---|
| `rovo:agent` **Ripple** | Chat agent: what's at risk, what changed, who depends on what, find related work, follow work |
| `rovo:agent` **Ripple impact check** | Judges an upstream change against each dependent's stated need and returns JSON verdicts; used by the Automation rule |
| `action` ×6 | `get-dependents`, `get-risk`, `get-upstream-changes`, `find-related` (GET); `follow-work`, `confirm-link` (UPDATE, after the user confirms) |
| `rovo:mcp` | Exposes the four read-only actions as MCP tools for Claude, IDEs and other agents |

Bonus prizes entered: **Rovo agents** (`rovo:agent` and `action`) and **Atlassian MCP** (`rovo:mcp`).

---

## 6. Why Ripple fits Apps for Software Teams

Software teams rarely ship alone. A feature depends on a platform team's API, a data team's export or another squad's epic, and each team plans in its own Jira project with its own sprints and releases. Cross-team dependencies are one of the most common reasons software work slips, and the usual tools (issue links, watchers, status meetings) all depend on someone remembering to tell the downstream team.

Ripple works with the data software teams already keep in Jira: epics and their children, sprints, fix versions, due dates, flags, "is blocked by" links and comments. It turns that data into a forecast and a slack number for each dependency. The engineering lead or delivery PM hears about a slip or a scope change while there is still time to adjust, and the upstream team sees who it affects at the moment they change a date. Neither team has to change how it works or fill in anything new.

It also meets engineers where they work. Through `rovo:mcp`, a developer can ask "is anything I depend on at risk?" from an MCP client such as Claude or an IDE, without opening Jira.

---

## 7. Experience building with Forge

**What worked well**

- **Declaring everything in the manifest.** Triggers, the scheduled job, the web trigger, panels, the admin page, two agents, six actions and an MCP server all install with the app. That made a near-zero-setup product possible.
- **Reusing Rovo actions.** The same action definitions serve the chat agent and the MCP server. Adding `rovo:mcp` was one short list of existing actions.
- **KVS custom entities with indexes** covered every query I needed, with no database to run.
- **UI Kit** gave panels that look native to Jira with very little styling work, and `rovo.open` made the jump from a panel into the agent feel built in.
- **`ignoreSelf` on triggers** stopped my own comments from re-triggering the app.
- **The manifest validator runs offline.** I wired it into `npm run check`, so manifest mistakes showed up before deploying.

**What I struggled with**

- **No way to call a Rovo agent from a Forge function.** Background AI needed a Jira Automation rule, a web trigger round trip and a shared secret. A Forge app also can't create, or even detect, the Automation rule it depends on.
- **Rovo agents inside Automation** can only call `GET` actions, and an agent that calls an action from a rule can return nothing. I needed a second agent with no actions as a workaround.
- **Docs and tooling disagreed.** The `rovo:mcp` docs say `app.rovo` metadata will be required, but the CLI's manifest schema rejected it when I added it.
- **Smaller papercuts:**
  - function keys are limited to 23 characters
  - `@forge/kvs` doesn't export its `Sort` enum
  - custom-entity indexes take several minutes to build after each deploy
  - product events can take up to 3 minutes to arrive, which makes live demos slow

**What I would improve**

- A supported API for a Forge app to invoke its own Rovo agent in the background, with usage counted against the app or the site.
- A way for an app to ship Automation rule templates in its manifest, or at least to check whether a rule exists.
- Keep the CLI manifest schema in step with the docs for preview modules.
- A local emulator for product events and Rovo agents, so the full loop can be tested without deploying and waiting.

---

## 8. AI tools used

- **Claude Code (Claude Opus)** was my main AI tool. I used it to turn the PM's feedback into requirements, research Forge and Rovo limits and competing apps, design the architecture, write and test the TypeScript code, and write the docs and this submission.
- **Rovo** is part of the product rather than a development tool: Ripple's two agents run on it.

[[Add any other AI tools you used.]]
