# Ripple — Requirements

Status: draft, 2026-12-14 · Codegeist 2026 entry · Technical design: [architecture.md](architecture.md)

Ripple tells a team when another team's work changes in a way that threatens its plan. It works even before anyone has linked the tickets, and before the other team has written them.

---

## 1. Problem

The idea comes from a delivery PM. The client and team names below are replaced with placeholders.

> One thing I'd love to see is better visibility and integration across Jira boards. We often have project tasks on multiple boards being handled by multiple teams. It would be great to have something that automatically identifies related tickets across projects and proactively notifies us when a dependency is blocked, delayed, or updated with info that could impact our work. Essentially, I'd love a way to connect the dots across teams so we're not relying on people to manually communicate every downstream impact.
>
> For instance, with the [client] project, the [upstream team's] work is still in discovery and the tickets haven't been groomed yet. I need to stay up to date on their due dates and progress to keep our work in line.

**Problem statement.** My team's plan depends on another team's work. When that work changes, I find out late and by accident. Jira only connects work that someone linked explicitly, and nobody tells me when their change affects me. The problem is worst early on, while the other team is still in discovery and has no tickets to link.

## 2. What the feedback actually asks for

| PM said | What it means | Requirement |
|---|---|---|
| "tasks on multiple boards… multiple teams" | One client program spans several Jira projects, and nothing groups them for this PM | Group work into a program across projects (R9) |
| "automatically identifies related tickets" | The links don't exist, and nobody will create them | Suggest relationships; never assume links exist (R5) |
| "blocked, delayed" | Changes to status, flags, due dates, sprints or releases | Detect risk from fields (R3) |
| "updated with info that could impact our work" | Changes to a description, acceptance criteria or comment, such as "switching file format" | Judge whether a change matters to *my* need (R4) |
| "proactively notifies" | Don't make me go and check | Send alerts, but only the ones that matter (R6, NFR2) |
| "not relying on people to manually communicate" | The other team won't do extra work | No extra work for the upstream team (R8, NFR4) |
| Upstream work "in discovery… not groomed" | The dependency exists before the tickets do | Follow a body of work, not one ticket, and track how mature it is (R1, R3) |
| "keep our work in line" | My dates depend on theirs | Compare their forecast with my need-by date (R2, R3) |

### What existing tools miss

Every tool we found starts from an explicit "blocks" link. In the PM's real case, the dependency exists before the tickets do. Three things are missing:

1. **Following work before it is linked, or before it has tickets.** In discovery, the early signals usually appear in Confluence discovery and decision pages, not in Jira.
2. **Judging whether a change matters to my work**, not just reporting that something changed.
3. **Filtering by slack.** A slipped date only matters if it threatens my need-by date. Without that filter, the app is as noisy as watching tickets.

## 3. Users

| Persona | Situation | What they need |
|---|---|---|
| **Downstream PM / delivery lead** (primary) | Owns a plan that depends on other teams | Early warnings that explain themselves, and one view of all upstream risk |
| **Upstream team lead** | Owns work that others depend on, often without knowing who | To know who depends on them, with no extra work |
| **Downstream engineers** | Build against upstream inputs | To know when they're unblocked, and when an input changes |
| **Program manager** (secondary) | Looks across a whole client program | A roll-up of risk across the program |

**Jobs to be done**

- **J1.** When I plan work that relies on another team, I want to record that reliance even if their work isn't defined yet, so I don't lose track of it.
- **J2.** When their work changes in a way that threatens my dates or scope, I want to hear about it promptly with the reason, so I can adjust in time.
- **J3.** When I don't know what's related, I want likely connections surfaced, so hidden dependencies don't surprise me.
- **J4.** When someone asks "are we on track?", I want one view of everything upstream, so I can answer without pinging four people.
- **J5.** *(Upstream)* When I change a date or scope, I want to see who downstream is affected, without having to hunt for them.

## 4. Existing solutions

| Option | What it does | Where it falls short |
|---|---|---|
| Jira issue links and watchers | Manual links; notifications on every change | Someone has to create the links; notifications are unfiltered and per issue |
| Jira Automation | Rules on events | Awkward across projects, uses execution quota, can't judge relevance |
| Jira Plans (Premium) | Shows explicit dependencies | Needs links and Premium; you have to go and look |
| [Tripwire](https://marketplace.atlassian.com/apps/709393635/tripwire-dependency-slip-alerts-for-jira) | Alerts when a linked blocker slips or goes quiet | Needs links |
| [Dependency Guard](https://marketplace.atlassian.com/apps/3010916545/dependency-guard-for-jira) | Blocks "Done" while blockers are open; notifies on unblock | Needs links |
| Unblocked (community post) | One notification when every blocker is resolved | Needs links |
| [Dependency Manager](https://marketplace.atlassian.com/apps/96931188/dependency-manager-for-jira), Linked Issue Dependency Mapper, Dependency Signal | Visualization | Needs links; you have to go and look |

**What Ripple does that these don't:** it follows work before links or tickets exist, judges whether a change matters to the stated need, and filters alerts by slack.

## 5. Core concept: the dependency

Everything in Ripple is evaluated against one record.

| Field | Example | Notes |
|---|---|---|
| Downstream item | `NW-88` "Build statement export parser" | The item at risk. An issue or an epic. |
| Upstream scope | Epic `FUL-1` "Fulcrum discovery" | One of: issue, epic (all its children), JQL filter, Confluence page |
| Need-by date | 2027-01-30 | When the downstream item needs the upstream work |
| What I need | "Final export file format: fields and encoding" | One sentence. Optional, but Ripple prompts for it, because R4 judges changes against it. |
| Owner | The PM who created it | Receives the @mentions |
| Program *(optional)* | "Northwind" | Groups dependencies for R9 |

Ripple computes and stores these values for each dependency: **forecast date**, **slack** (need-by − forecast), **maturity** and **status** (`on track` / `at risk` / `late` / `unknown`).

## 6. Functional requirements

Priority: **Must** = in the hackathon MVP · **Should** = planned, can be cut · **Later** = after the hackathon.

### R1 — Follow upstream work at any stage · Must

- The upstream scope can be an issue, an epic (all its children) or a JQL filter. A **Confluence page** is a *Should* (see the cut line in [architecture.md](architecture.md#11-build-plan)).
- When a new issue enters a followed scope, Ripple adopts it automatically.
- *Acceptance:* a new child issue created under a followed epic appears in the downstream panel within 5 minutes.

### R2 — Record the need · Must

- From the downstream issue panel, a user picks the scope, sets a need-by date and writes the "what I need" sentence.
- *Acceptance:* creating a dependency takes ≤ 2 minutes and ≤ 4 fields, and needs no admin.

### R3 — Detect risk from fields (no AI) · Must

| Signal | Trigger | Example alert |
|---|---|---|
| **Blocked** | The upstream issue is flagged, enters a "blocked" status, or gains an open "is blocked by" link | "FUL-14 was flagged as blocked by Dana." |
| **Slip** | The forecast date moves later and slack drops below the threshold (default 5 days) or below zero | "FUL-14 is now due Feb 10, 11 days after NW-88's need-by (Jan 30)." |
| **Stale** | An open upstream issue has no updates for N days (default 7) | "FUL-14 has had no activity for 9 days." |
| **Not scheduled** | Fewer than M days (default 21) remain to the need-by date and the scope still has issues with no date, sprint or estimate, or no child issues at all | "Fulcrum discovery has no scheduled work, and NW-88 needs it in 18 days." |
| **Delivered** *(good news)* | Everything in scope is done | "Everything NW-88 depends on in FUL-1 is done." |

- **Forecast date:** the due date if set; otherwise the end of the issue's current sprint; otherwise the fix version's release date; otherwise unknown. For an epic or JQL scope, it's the latest forecast among the open issues.
- *Acceptance:* thresholds can be configured per site. Changing a due date on a followed issue updates status and slack within 5 minutes.

### R4 — Flag changes that matter (AI, via Rovo) · Must, with a fallback

- **Inputs:** comments and description edits on followed issues, plus an acceptance-criteria field if an admin configures one. Edits to followed Confluence pages are a *Should*.
- The Ripple Rovo agent judges each change against the "what I need" sentence. It returns `impact: high | medium | none`, a one-sentence reason and the relevant quote.
- `high` posts an alert (R6). `medium` shows in the panel only. `none` is dropped.
- **Needs a one-time admin "connect" step** (a Jira Automation rule; see [architecture.md](architecture.md#6-ai-impact-path-automation--rovo)).
- **Fallback when not connected:** if the changed text overlaps with keywords from the "what I need" sentence, Ripple shows a "possible impact" item with an **Ask Ripple** button. The button opens the agent, which judges the change on demand.
- *Acceptance:* in the demo data, a comment that changes the file format raises a `high` alert on NW-88 with a correct reason. An unrelated comment ("moved standup to 10am") raises nothing.

### R5 — Suggest related work · Must (basic) / Should (Teamwork Graph)

- **Candidates:** JQL text search using keywords from the downstream summary and description; shared epic, labels, components or fix version; and issue keys mentioned in text. With Teamwork Graph, also Jira–Confluence–people connections.
- Candidates appear in the downstream panel. The Ripple agent can rank and explain them when asked.
- **Confirm** creates a real Jira issue link (the user chooses "is blocked by" or "relates to") and a dependency. **Dismiss** is remembered.
- *Acceptance:* in the demo data, the upstream ticket that defines the file spec is among the top 3 suggestions for NW-88.

### R6 — Deliver alerts where the work is · Must

- **Downstream issue panel:** each dependency with its status, slack, forecast, latest change and alert history.
- **Comment with an @mention of the owner** on the downstream issue, for status changes into `at risk` or `late` and for `high` impact verdicts. The comment shows only minimal content (see NFR1).
- Each alert has 👍/👎 buttons, which give a usefulness rate for the demo.
- *Acceptance:* each alert states what changed, who changed it, and why it matters (slack arithmetic or a quote).

### R7 — Respect permissions · Must

See NFR1.

### R8 — "Who depends on this" panel on upstream issues · Must

- Shows downstream items, their need-by dates and the slack against the current forecast. The upstream team sees the impact of a date change at the moment they make it, without doing anything extra.
- Downstream details are shown only to viewers who can browse the downstream issue.

### R9 — Program view · Should

- A global page that lists every dependency, grouped by program and sorted by risk.

### R10 — Rovo agent "Ripple" · Must

- Answers questions such as:
  - "What's at risk for Northwind?"
  - "Why is NW-88 at risk?"
  - "What changed upstream this week?"
  - "Follow FUL-1 for NW-88, need by Jan 30, I need the export file format."
- Opens from both panels with a pre-filled prompt ("Ask Ripple").
- Also acts as the judge for R4 and the ranker for R5.

### R11 — MCP server · Should

- Exposes Ripple's read-only tools through `rovo:mcp`, so Claude, an IDE or other agents can ask Ripple about dependency risk.

### Later

Email or Slack digests · Microsoft Teams · dependencies across separate Jira sites · learning from 👍/👎 feedback · Jira Plans sync · goals and projects in Atlassian Home as an upstream scope.

## 7. Requirements from the hackathon rules and rubric

The rubric weights five criteria at 20% each: technological implementation, design, potential impact, innovation and presentation.

| ID | Source | Requirement |
|---|---|---|
| **H1** | Judges install the app and test it. The rubric rejects "a single hardcoded demo path." | A judge sees a real alert within about 5 minutes of installing, on an empty site. Ship a **"Load sample program"** button that creates the demo issues (and a Confluence page, if R1's Confluence scope ships), plus a written test script. |
| **H2** | Same | Everything works on any project, any JQL and any field configuration. No hardcoded project keys or field IDs. |
| **H3** | Design: "complete, coherent product experience" | One connected flow: install → follow → panel → alert → upstream panel → agent. |
| **H4** | Impact: "credible, specific case… real audience" | Open with the PM quote (anonymized, with their OK) and one real time they found out too late. |
| **H5** | Presentation: video under 5 minutes, end to end | Follow the script in §9, using fictional data only. |

**Submission checklist**

- [ ] Installation link ("Start sharing your app"), with test instructions.
- [ ] Public YouTube video under 5 minutes.
- [ ] Category: **Apps for Software Teams**.
- [ ] Bonus prizes: **Rovo agents** (`rovo:agent` and `rovo:action`), **Teamwork Graph** (if it ships) and **MCP** (`rovo:mcp`, if it ships), with what each bonus needs.
- [ ] Explanation of how the app meets the Forge requirement, with the list of modules.
- [ ] Devpost form complete before the deadline. The pasted brief has no deadline; secondary sources say **2026-12-22 12:00 PM PT**, so confirm it on Devpost.

## 8. Non-functional requirements

| ID | Requirement |
|---|---|
| **NFR1 Permissions** | Never show a user an issue or page they can't browse. UI data loads as the user (`asUser`). Alert comments posted on a downstream issue can be read by people who can't see the upstream project. So comments carry only the upstream key, the type of change and a link to the panel, and the panel shows details (quotes, dates, reasons) only after checking the viewer's permission. |
| **NFR2 Noise** | Alert only when status changes or slack drops by a material amount, and suppress duplicates within a time window. Everything else stays in the panel. Target: ≥ 70% of alerts rated 👍 in testing. |
| **NFR3 Latency** | Field-based alerts arrive within 5 minutes of the upstream change, and AI alerts within 10 minutes. Forge product events alone can take up to 3 minutes to arrive. |
| **NFR4 Setup** | The core features need no setup after install. Creating a dependency takes ≤ 2 minutes. The AI connect step takes an admin ≤ 5 minutes. The upstream team never has to set anything up. |
| **NFR5 No hardcoding** | Any project and field configuration. Optional fields, such as acceptance criteria, are chosen in settings. |
| **NFR6 Cost** | Rovo credits are spent only on changes to followed work, filtered before the agent runs. |
| **NFR7 Data stays in Atlassian** | No outbound calls to external services. The only inbound endpoint is the web trigger. |

## 9. Demo storyline (fictional data)

- **Downstream:** program **Northwind**, project `NW`.
- **Upstream:** the **Fulcrum** team, project `FUL`.

| Time | Scene |
|---|---|
| 0:00–0:30 | The problem: the PM quote (anonymized) and the cost of finding out late. |
| 0:30–1:15 | The PM follows epic `FUL-1` "Fulcrum discovery" from `NW-88`. Need-by is Jan 30; the need is "final export file format". The epic has no groomed tickets, so the status reads **at risk: not scheduled**. |
| 1:15–2:00 | Fulcrum grooms the epic, and the new tickets are adopted automatically. Ripple suggests `FUL-14` "Define export file spec", and the PM confirms, which creates a real link. |
| 2:00–2:45 | Fulcrum sets `FUL-14` due Feb 10. `NW-88` gets an @mention: *11 days after your need-by*. On `FUL-14`, the "Who depends on this" panel shows the impact to the Fulcrum lead. |
| 2:45–3:30 | A Fulcrum comment says "Switching export to fixed-width." The Rovo agent flags a `high` impact against "final export file format", with the quote. |
| 3:30–4:15 | The PM opens "Ask Ripple" and asks *"What's at risk for Northwind?"*. Then the same question goes through MCP from Claude or an IDE. |
| 4:15–4:45 | How it works: Forge modules, Rovo, zero-setup install, and the bonus prizes entered. |

## 10. Open questions for the PM

1. How do you find out about upstream changes today, and how late? What was one recent miss, and what did it cost? *(Needed for the impact pitch.)*
2. Are your team and the upstream team on the **same Jira site**? If not, a Forge app can't see across sites, and the scope changes a lot.
3. Where do you want alerts: Jira, email, Slack or Teams?
4. Would you enter a need-by date and one sentence per dependency?
5. Can anything appear on the upstream team's tickets (R8), or must Ripple be invisible to them?
6. Do you have Jira Premium or Plans? Do teams use issue links at all?
7. May we quote your feedback, anonymized, in the demo video?

## Sources

- Codegeist 2026 brief (pasted from Devpost, 2026-12-14); deadline from [tierones](https://tierones.io/opportunities/codegeist-2026) and [reconscribe](https://reconscribe.com/atlassian-codegeist-2026/)
- Competitors: [Tripwire](https://marketplace.atlassian.com/apps/709393635/tripwire-dependency-slip-alerts-for-jira), [Dependency Guard](https://marketplace.atlassian.com/apps/3010916545/dependency-guard-for-jira), [Dependency Manager](https://marketplace.atlassian.com/apps/96931188/dependency-manager-for-jira)
- Community: [Who tells your team when another team's ticket slips?](https://community.atlassian.com/forums/App-Central-discussions/Who-tells-your-team-when-another-team-s-ticket-slips/m-p/3268781), [Every engineering team tracks blocked work…](https://community.atlassian.com/forums/App-Central-articles/Every-engineering-team-tracks-blocked-work-So-why-do-developers/ba-p/3263778)
