# Ripple — Architecture and decisions

Status: draft, 2026-12-14 · Product requirements: [requirements.md](requirements.md)

Items marked **(verify)** are unconfirmed against current Forge docs. Each one is covered by a day-1 check in §10.

---

## 1. Decision: Rovo, not Forge LLMs, for the AI layer (2026-12-14)

**Context.** R4 (flag changes that matter) needs AI judgment whenever followed work changes. There are two ways to run it:

| Option | Background AI with no setup | Cost to us | Fit with the brief |
|---|---|---|---|
| Forge LLM called from a Forge trigger | ✅ | Billed per call; Codegeist gives no credits | Optional |
| **Rovo agent run by a Jira Automation rule** | ❌ An admin must create the rule once | Rovo credits on the installing site | Brief: "Many AI-powered use cases can be built with Rovo instead"; also earns the Rovo agent bonus |

**Decision.** Use Rovo.

**Consequences.**

- A Forge app has **no supported API to call a Rovo agent** (feature request ECO-629). Agents run in the background only through a Jira Automation rule's "Use Rovo agent" action.
- **Forge apps can't create Automation rules.** The Automation Rule Management API doesn't accept Forge or OAuth 2.0 apps. A Jira admin creates the rule once. Ripple's watched work spans projects, so the rule must cover several projects or the whole site.
- **Agents started by Automation can only call `GET` actions.** `CREATE`, `UPDATE`, `DELETE` and `TRIGGER` actions are blocked. So the agent only *reads and judges*. Its verdict returns to Ripple through the rule's "Send web request" step, and Ripple does the writing.
- **Even GET actions are unreliable there.** [ROVO-1148](https://jira.atlassian.com/browse/ROVO-1148) (marked fixed in October 2026) describes an agent started by Automation that tries to call an action and ends with no reply. So the rule doesn't rely on actions (2026-12-20). It fetches the dependents from Ripple's web trigger first, the prompt carries everything, and the rule uses a second agent with no actions, **Ripple impact check** (§6.1, §7). This design worked end to end on the dev site. Nobody tested whether the first design, with an agent that calls `get-dependents`, would have worked: its empty bodies turned out to come from the web request's body setting, not from the agent.
- **The product works with no setup.** Field-based alerts and the agent in chat need nothing configured. AI impact detection is an optional "connect" step on the admin page (§8).

## 1a. Decision: an importable rule, plus AI on demand (2026-12-19)

**Context.** Building the Automation rule by hand took 7 steps: the trigger, the scope, a JQL condition, the agent action with a long prompt, and a web request with a URL, a secret header and a body. Average users and judges would skip it, and never see the AI.

**Decision.**

- **Ship the rule as a file.** Jira Automation can import rules from JSON (Global automation → ⋯ → Import rules; imported rules start disabled). Ripple keeps a template captured from a real export and fills in the installing site's values when an admin downloads it. Setup becomes **Download rule → Import → Pick the agent → Turn on** (the agent's IDs differ on each site; see §6.1).
- **AI with no setup.** Every possible-impact alert in the panel has **Ask Ripple to check**, which opens the agent in chat with the change filled in.
- The manual steps stay on the admin page as a fallback, and are how the template is first captured.

## 2. Overview

```
Change to an issue in followed upstream work (issue created / updated / commented)
 │
 ├─► Forge trigger (no AI, installed with the app)
 │     match against followed scopes → recompute forecast, slack, status → alert on status change
 │     + scheduledTrigger (daily): stale work, not yet scheduled, re-sync JQL scopes
 │
 └─► Jira Automation rule (created by an admin, optional)
       condition: issue has the ripple "followed" property  ← set by Ripple, keeps Rovo costs down
       ├─ Send web request GET ?context={{issue.key}} → Ripple web trigger → downstream items, need-by dates, "what I need"
       ├─ Use Rovo agent "Ripple impact check" (no actions) with prompt = the change + {{webResponse.body.dependents}}
       │     └─ returns JSON verdicts (no action calls: unreliable in Automation, ROVO-1148)
       └─ Send web request POST → Ripple web trigger → store verdict → comment + @mention, panel update

Panels ─ "Ask Ripple" (rovo.open) ─► Ripple agent in chat (GET actions + write actions, chat only)
Same read actions ─► rovo:mcp ─► MCP clients (Claude, IDEs, other agents)
```

## 3. Forge modules

| Module | Purpose | Installed automatically? |
|---|---|---|
| `trigger`: `avi:jira:created:issue`, `avi:jira:updated:issue`, `avi:jira:commented:issue` (fires on comment create *and* edit), with `filter: ignoreSelf: true` | Field-based risk, scope adoption, keyword fallback. Events can take up to 3 minutes to arrive. | ✅ |
| `trigger`: `avi:confluence:updated:page` *(Should)* | Followed Confluence pages | ✅ |
| `scheduledTrigger` (daily) | Stale and not-scheduled checks; re-evaluate JQL scopes | ✅ |
| `webtrigger` `ripple-verdict` | Receives agent verdicts from the Automation rule | ✅ (one URL per site, from `webTrigger.getUrl()`) |
| `jira:issuePanel` ×1 | One panel showing both the downstream view (dependencies) and the upstream view ("who depends on this") | ✅ |
| `jira:adminPage` | Settings, thresholds, AI connect step, sample data loader | ✅ |
| `jira:globalPage` *(Should)* | Program view (R9) | ✅ |
| `jira:entityProperty` | Makes the `ripple.followed` issue property searchable in JQL as `rippleFollowed`, for the rule's condition | ✅ |
| `rovo:agent` "Ripple" | Chat Q&A, R4 judge, R5 ranker | ✅ |
| `rovo:action` ×N | See §7 | ✅ |
| `rovo:mcp` (Preview) *(Should)* | MCP bonus | ✅ |
| Storage: Forge KVS custom entities or Forge SQL (decide on day 1) | Dependencies, alerts, suggestions, settings | ✅ |
| **Jira Automation rule** | Background AI (R4) | ❌ An admin creates it (§6) |

## 4. Data model

```
Dependency
  id, ownerAccountId, program?
  downstream: { issueKey }
  scope: { type: issue | epic | jql | confluencePage, value }
  needBy: date, need: string
  computed: { forecast?: date, slackDays?: int, status: onTrack | atRisk | late | unknown,
              maturity: { total, scheduled, estimated, done }, evaluatedAt }
  matchedIssueKeys: string[]        # current members of the scope (for JQL, re-synced daily)

Alert
  id, dependencyId, type: blocked | slip | stale | notScheduled | delivered | impact | possibleImpact
  upstreamKey, changedBy, summary, reason?, quote?, impact?: high | medium
  createdAt, dedupeKey, feedback?: up | down, commentId?

Suggestion
  downstreamKey, upstreamKey, score, signals: string[], state: pending | confirmed | dismissed

Settings (per site)
  thresholds: { slackWarnDays: 5, staleDays: 7, notScheduledDays: 21 }
  acceptanceCriteriaFieldId?, verdictSecret, aiConnectedAt?
```

## 5. Event pipeline

### 5.1 Scope matching

For each upstream event, find the dependencies whose scope covers the issue:

| Scope | Covers the issue when |
|---|---|
| `issue` | The key matches |
| `epic` | The issue's parent is the epic (also catches new child issues) |
| `jql` | `(<jql>) AND key = X` returns the issue. There is one query per JQL dependency, which is fine at hackathon scale. The daily job re-syncs `matchedIssueKeys`. |

When an issue becomes part of a followed scope, Ripple sets the issue property `ripple.followed = true`. When it leaves, Ripple clears it. The Automation rule filters on this property.

### 5.2 Risk evaluation

- **Forecast:** due date → end of the current sprint → fix version release date → unknown. For epic and JQL scopes, it's the latest forecast among the open issues.
- **Slack** = `needBy − forecast`, in days.
- **Status** (the first matching rule wins):
  - `late`: slack < 0.
  - `atRisk`: blocked, or slack < `slackWarnDays`, or not scheduled within `notScheduledDays` of the need-by date, or stale.
  - `unknown`: no forecast, but more than `notScheduledDays` remain.
  - `onTrack`: everything else.

### 5.3 When to alert

- Alert only when the status changes, or when slack drops by ≥ `slackWarnDays` while the status stays the same.
- `dedupeKey = dependencyId + type + upstreamKey + newValue`. Suppress a repeat within 24 hours.
- The comment goes on the downstream issue and @mentions the owner. It carries **minimal content**: the upstream key, the type of change and a link to the panel (NFR1).

## 6. AI impact path (Automation + Rovo)

### 6.1 The rule the admin imports

**Importable file (default).** `src/shared/ruleTemplateData.ts` holds a rule export with placeholders (`__RIPPLE_URL__`, `__RIPPLE_SECRET__`, `__CLOUD_ID__`, `__SITE_URL__`, `__APP_ID__`, `__ENVIRONMENT_ID__`, `__INSTALLATION_ID__`). Replacement works on the raw text, so it doesn't depend on Jira's export format (`src/shared/ruleTemplate.ts`).

- **Capture (once, by a developer).** Build the rule by hand on the dev site (the table below), check that it works, then export it. Run `npm run rule:template -- <export.json> --url <web trigger URL> --secret <secret>`. The script reads the app id from `manifest.yml` and detects the environment id and cloud id in the export. It warns about account ids and site hosts left behind. Delete the export afterwards: it holds the real secret. A test fails if the committed template still holds a URL or secret.
- **Download (admin).** The admin-only resolver `prepareRuleDownload` fills the template with this site's web trigger URL and secret, the cloud id and site URL from the resolver context, and the app, environment and installation ids from `getAppContext()`. It stores the file as a KVS secret behind a random token for 10 minutes. The browser then fetches `GET <web trigger URL>?download=<token>`, which returns it as `ripple-automation-rule.json`.
- **Captured 2026-12-20** from the working rule on the dev site. Besides the URL, secret and cloud id (in the trigger, the scope, the rule home and the Rovo connection), the script also does three things:
  - it replaces the author's account id with `__AUTHOR_ACCOUNT_ID__`, filled with the downloading admin's id
  - it renames the rule to `Ripple: AI impact detection`
  - it adds a description

  The actor stays as is: it's the Automation for Jira account, the same on every site.
- **What the export showed about the agent.** The *Use Rovo agent* step names the agent by ids that Ripple can't compute: `agentId`/`agentNamedId` (a UUID), `activationId`, and `agentAAID` (the agent's account, `712020:…`). There is no app or environment id in it. These may only be valid on the dev site and the development environment.
- **What the import asks (tested 2026-12-20, same site).** Jira asks whether to import the owner, and the imported Rovo connection must be re-authenticated in the *Use Rovo agent* step. A file with no connection and no author was also tried. Both prompts still appeared, and the connection broke, so the file keeps them. The admin page's steps 2 and 3 tell admins to expect both prompts, and to check that the agent is *Ripple impact check*.
- **Agent ids don't carry over (tested 2026-12-22, second site, production install).** After import, the *Use Rovo agent* step shows the right name but says "The agent selected for this rule is no longer available". The admin has to choose *Ripple impact check* again. The admin page, README and testing instructions say so.
- **Unverified:**
  - whether Forge keeps the `Content-Disposition` header
  - whether the `/jira/settings/automation` link opens Global automation

  Check them by importing on a second site.

**Manual steps (fallback).** The admin page lists these with the values to copy. Two rules are needed (or one, if a trigger for several issue events exists **(verify)**). An export can hold both, at no extra cost to the admin:

| Step | Rule A | Rule B |
|---|---|---|
| Trigger | Work item commented | Field value changed: Description (plus the acceptance-criteria field, if configured) |
| Scope | Several projects or the whole site | Same |
| Condition | JQL: `rippleFollowed = true` (the property's alias) | Same |
| Action 1 | **Send web request**: GET `<web trigger URL>?context={{issue.key}}`, header `X-Ripple-Secret: <verdictSecret>`, wait for the response. Returns `{"issueKey", "dependents": "<one line per dependent>"}` | Same |
| Action 2 | **Use Rovo agent** → **Ripple impact check** (the agent with no actions), with the prompt template below | Same |
| Action 3 | **Send web request**: POST to the web trigger URL, header `X-Ripple-Secret: <verdictSecret>`, body = custom data `{{agentResponse}}` | Same |

The first request exists because of ROVO-1148: an agent started by Automation that tries to call one of its actions can end with no text.

**Body setting.** In both web requests, "Web request body" defaults to *Empty*. The POST must be set to **Custom data** containing `{{agentResponse}}`. Otherwise Ripple gets an empty body and answers 400, and the audit log says so. On the dev site this caused every failed run while the rule was being built by hand. The dependents' needs stay behind the secret. Putting them in an issue property instead would show them to anyone who can view the upstream item, including people who can't see the downstream item.

**Prompt template (sketch)**

The exact text is `AGENT_RULE_PROMPT` in `src/shared/rule.ts`.

```
An upstream work item changed. Issue: {{issue.key}}. Change: {{comment.body}} / {{changelog}}.
Downstream work that depends on it, and what each said it needs: {{webResponse.body.dependents}}
Everything you need is above: do not call any actions. For each dependent, decide whether
this change affects what they said they need. Reply with JSON only:
{"issueKey": "...", "verdicts": [{"downstreamKey": "...", "impact": "high|medium|none",
 "reason": "<one sentence>", "quote": "<the exact words from the change>"}]}
```

### 6.2 The web trigger handler

1. Check `X-Ripple-Secret` against the settings, and reject the request if it doesn't match. A `GET ?context=<key>` (the rule's first step) answers with the dependents list and stops here.
2. Parse the verdicts and ignore any `downstreamKey` that isn't a real dependency of `issueKey`. Never trust the agent's output blindly.
3. Store each verdict as an `Alert` of type `impact`. For `high`, post the minimal comment and @mention the owner.
4. Set `aiConnectedAt`, so the admin page shows "AI impact detection: connected ✓".

### 6.3 Fallback (the rule isn't connected, or the agent fails)

The Forge comment and update triggers check the changed text for keywords from each "what I need" sentence. A match creates an alert of type `possibleImpact` in the panel, with an **Ask Ripple to check** button. The button calls `rovo.open`, opening the agent with a prompt filled in to judge that change. The agent's prompt answers in plain words in chat, and in JSON only when the request asks for it (the rule's prompt does).

## 7. Rovo agent "Ripple" and its actions

| Action | Verb | Can Automation call it? | Purpose |
|---|---|---|---|
| `getDependents(issueKey)` | GET | Allowed, but the rule doesn't rely on it (ROVO-1148); it uses `GET ?context=` | Downstream items, need-by dates and "what I need" for an upstream issue |
| `getRisk(issueKey \| program)` | GET | Allowed, not used | Status, slack and forecast for dependencies |
| `getUpstreamChanges(scope, since)` | GET | Allowed, not used | Recent alerts and changes |
| `findRelated(issueKey)` | GET | Allowed, not used | R5 candidates, for the agent to rank and explain |
| `followWork(downstreamKey, scope, needBy, need)` | UPDATE | ❌ chat only | Create a dependency |
| `confirmLink(downstreamKey, upstreamKey, linkType)` | UPDATE | ❌ chat only | Create an issue link and a dependency |

`rovo:mcp` exposes the four GET actions as MCP tools.

A second agent, **Ripple impact check** (`ripple-impact-check`, prompt `resources/agent/judge.md`), has no actions. Only the Automation rule uses it: it judges from the prompt and replies with JSON. Chat users use **Ripple**.

## 8. Setup experience

1. **Install** (a site admin approves permissions). Everything except the Automation rule is active.
2. **"Connect AI impact detection."** The admin page's first section. Three steps (§6.1):
   1. **Download rule.** Ripple fills in the site's details.
   2. **Import** it in Global automation (⋯ → Import rules). The page has a link there. If Jira asks whether to import the owner, either answer works.
   3. **Open the rule, re-authenticate its Rovo connection, and turn it on.** Imported connections always need re-authenticating, and imported rules start off.

   The steps are always shown. Ripple can't read Automation rules, so it can't tell whether one exists. "Connected" only means a verdict arrived at least once. A rule that was later turned off or deleted still shows as Connected, so the page says so. After a download, the status lozenge reads "Waiting for the first verdict", and the page checks every 10 seconds for 5 minutes until it shows "Connected". The manual steps sit behind "Set it up by hand instead". They are also the only steps shown until a template has been captured.
3. **Alert thresholds** (settings).
4. **Optional, last on the page: "Load sample program."** Creates the Northwind (`NW`) and Fulcrum (`FUL`) demo issues in two projects the admin chooses, and creates the dependencies. This is H1.

## 9. Permissions

- **Resolvers and panels** fetch Jira and Confluence data `asUser()`. A viewer only sees issues they can browse.
- **Triggers and the web trigger** run as the app. They write minimal comments only (NFR1). Details are rendered in the panel, behind a check of the viewer's permission.
- The R8 upstream panel shows a downstream item's details only if the viewer can browse it. Otherwise it shows "1 restricted item".

## 10. Day-1 checks (go/no-go)

| # | Check | If it fails |
|---|---|---|
| S1 | A Forge `rovo:agent` can be selected in the "Use Rovo agent" Automation action; it calls a GET action; `{{agentResponse}}` reaches the web trigger through "Send web request" | R4 falls back to on-demand judgment plus keyword matching (§6.3). If it passes, export the rule and capture the template (§6.1). **Passed 2026-12-20** with the current rule (fetch dependents → Ripple impact check → POST verdict): TD-2 comment → `Verdicts applied {accepted: 1}`. Earlier empty bodies came from the POST's body setting (§6.1) |
| S2 | Rovo is enabled on a fresh developer site (the judges' setup) | Core features still work; note it in the submission |
| S3 | A `rovo:mcp` hello world works | Drop the MCP bonus |
| S4 | Forge can call the Teamwork Graph API, and it returns links between issues and pages | R5 uses JQL and REST only; drop the Teamwork Graph bonus |
| S5 | The `jira:entityProperty` alias can be searched in an Automation JQL condition | No property filter: the rule runs on every change (more Rovo credits) |
| S6 | The sharing install link works on a second site, with Jira and Confluence scopes | Fix permissions or scopes before building features |
| S7 | ✅ *Confirmed in the docs (2026-12-14):* Forge triggers support `filter: ignoreSelf: true`. The handler also checks `selfGenerated`. | — |
| S8 | The Forge changelog and ECO-629: can Forge now call an agent directly? | If yes, drop the Automation rule and its setup step |
| S9 | `createLink(..., 'blockedBy')` makes the downstream item show "is blocked by \<upstream\>" (marked `VERIFY` in `src/infra/jira.ts`) | Swap `inwardIssue` and `outwardIssue` |
| S10 | `app.rovo` metadata: the `rovo:mcp` docs require it from 2027-01-05, inside the judging window, but `@forge/manifest` 13.10.0 (CLI 16.1.0) rejects it | Add it as soon as the CLI accepts it (TODO in `manifest.yml`); otherwise drop `rovo:mcp` before Jan 5 |

**Findings from scaffolding (2026-12-14)**

- `@forge/api` has `requestTeamworkGraph(query, variables, …)` on its request API. That's the starting point for S4.
- External MCP clients are **off by default**. A site admin turns them on in Atlassian Administration → Apps → Sites → *site* → Connected apps. The endpoint is `https://mcp.atlassian.com/forge/<appId>` and uses OAuth 2.1. Rovo Studio agents can use the tools without that switch.
- Forge function keys are limited to 23 characters. The validator enforces this, so the action functions are named `act-*`.
- `rovo.open({ type: 'forge', agentKey, agentName, prompt })` only opens agents from the same app. `rovo.isEnabled()` tells the UI whether Rovo is on.
- `@forge/kvs` doesn't export its `Sort` enum, so the store sorts query results in memory.

## 11. Build plan

The deadline is assumed to be **Tue 2026-12-22 12:00 PM PT** (confirm on Devpost). The target is to submit by 10:00 AM PT.

| Day | Work |
|---|---|
| Mon 12-14 | ✅ Docs. Forge CLI login, developer site. |
| Tue 12-15 | Scaffold. Checks S1–S8, then go/no-go. Choose the storage option. |
| Wed 12-16 | Data model. Follow flow (R1 for issue, epic and JQL; R2). Panel skeleton. |
| Thu 12-17 | Event pipeline: scope matching, the `followed` property, R3, scheduled trigger, alert comments (R6). |
| Fri 12-18 | Rovo agent and actions (R10). AI path (R4) with the web trigger. Keyword fallback. Admin "connect" page. |
| Sat 12-19 | Upstream panel (R8). Suggestions (R5). Permissions pass (R7). |
| Sun 12-20 | Sample data loader (H1). Program view (R9). `rovo:mcp` (R11). Confluence scope, if time allows. |
| Mon 12-21 | Install on a clean site through the sharing link and fix what breaks. Record the video. Write the Devpost text. |
| Tue 12-22 | Final checks; submit by 10:00 AM PT. |

**Cut line.** If behind schedule on Sat 12-19, cut in this order: Confluence scope → R9 program view → R11 MCP → Teamwork Graph in R5.

**Never cut:** R1–R4, R6–R8, R10 and H1.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Judges skip the Automation rule and never see AI alerts | The core features need no setup; the keyword fallback still points to the agent; the video shows the connect step |
| Rovo credits are consumed on judges' sites | The property filter limits runs to followed work |
| `rovo:mcp` is in preview and may be unstable | Treat it as a *Should*; check it early (S3) |
| Alert comments leak upstream details | Minimal comments; details only in the permission-checked panel |
| Evaluating JQL scopes gets expensive | One query per JQL dependency per event; daily re-sync; fine at demo scale |
| Overlap with link-based competitors | Lead the pitch with following pre-ticket work, judging relevance, and filtering by slack |

## Sources

- [Forge `rovo:action` (read-only limit for Automation-triggered agents)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)
- [Forge bridge `rovo.open`](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/)
- [Rovo MCP module (Preview)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) · [hello world](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/)
- [Automate Rovo agents](https://support.atlassian.com/rovo/docs/agents-in-automations/)
- [Automation Rule Management API GA](https://community.atlassian.com/forums/Automation-articles/Automation-Rule-Management-API-is-now-Generally-Available/ba-p/3115881) · [Forge/OAuth2 can't access it](https://community.atlassian.com/forums/Jira-Service-Management/Create-Automation-for-Jira-via-API/qaq-p/3117515)
- [Trigger a Rovo agent from a Forge function? (ECO-629)](https://community.developer.atlassian.com/t/trigger-a-rovo-agent-from-a-forge-function/87749)
- [AUTO-1897: agentResponse smart value issue](https://jira.atlassian.com/browse/AUTO-1897)
- [ROVO-1148: agent in Automation returns an empty response when it calls a tool](https://jira.atlassian.com/browse/ROVO-1148)
- [Automation smart values for Rovo agents](https://support.atlassian.com/cloud-automation/docs/automation-smart-values-rovo-agents/)
- [Build a Jira issue analyst Rovo agent](https://developer.atlassian.com/platform/forge/build-a-jira-issue-analyst-rovo-agent/)
- Examples of the same pattern: [rovo-automation-builder](https://github.com/MarwanHazeeq/rovo-automation-builder), [TriageMate](https://github.com/dcz66614/triagemate)
