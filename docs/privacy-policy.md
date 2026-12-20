# Ripple privacy policy

**Effective date:** 20 December 2026

Ripple is a Forge app for Jira Cloud. It alerts teams when work they depend on in other Jira projects changes in a way that threatens their plans. It is developed by [DEVELOPER NAME] ("we", "us"). This policy explains what data Ripple reads, stores and shares, and how to reach us.

## Summary

- Ripple runs entirely on Atlassian's Forge platform. We run no servers of our own, and Ripple sends no data outside Atlassian.
- Ripple keeps its data in Atlassian-hosted Forge storage for your site, in your site's data residency location.
- Ripple's AI features use Atlassian Rovo. Ripple uses no other AI service.
- Ripple has no analytics, tracking, cookies or advertising. We don't sell data or share it with anyone.
- The only Ripple data we can see is short operational logs. Atlassian keeps those logs for 30 days, and your site admin can turn our access to them off.

## Data Ripple reads from Jira

Ripple reads only what it needs to follow dependencies and judge risk:

- **Work items in a dependency.** This covers the key, project, summary, description, status, due date, sprint, fix versions and their release dates, estimates and story points, flag, labels, components, parent, issue links, last-updated time and assignee.
- **Change events.** When a work item is created, updated or commented on, Jira tells Ripple. The event includes the changed fields, the new comment or description text, and the account ID of the person who made the change. Ripple ignores the event unless the work item is one it follows.
- **Your site's field list.** Ripple uses it to find fields such as sprint and story points, whose IDs differ between sites.
- **Permissions.** Ripple checks which work items the current person can browse, and whether they are a Jira admin.
- **Your account ID.** Ripple reads it when you use the Ripple panel, the admin page or the Ripple agent.

The Ripple panel, the admin page and the Ripple agent read Jira as the signed-in person, so Jira applies that person's permissions. Product events and the daily check read Jira as the app.

Ripple identifies people only by their Atlassian account ID. It doesn't store names or email addresses.

## Data Ripple stores

Ripple stores the following in Forge hosted storage on your site. Secrets go in Forge's encrypted secret store.

| What | What it contains | When it is deleted |
|---|---|---|
| **Dependencies** | <ul><li>The downstream work item key.</li><li>The account ID of the person who created the dependency.</li><li>An optional program name.</li><li>What the dependency follows: a work item key, an epic key or a JQL filter.</li><li>The need-by date.</li><li>The one-sentence "what we need" text.</li><li>The creation time.</li><li>The latest risk evaluation: forecast date, slack, status, reasons, and the keys of blocked or quiet work items.</li></ul> | When its creator removes it, or when Ripple is uninstalled |
| **Followed items** | Which upstream work items belong to each dependency | When the dependency is removed, when an item leaves its scope, or when Ripple is uninstalled |
| **Alerts** | <ul><li>The downstream and upstream work item keys.</li><li>The type of change.</li><li>A short summary and reason.</li><li>For impact alerts, a short quote from the upstream comment or description. The quote is copied text, so it can contain anything the original said.</li><li>The impact level.</li><li>The account ID of the person who made the change.</li><li>The time.</li><li>Whether Ripple posted a comment.</li><li>Any 👍 or 👎 feedback.</li></ul> | Kept as history while Ripple is installed; deleted when Ripple is uninstalled |
| **Dismissed suggestions** | Pairs of work item keys that someone marked **Not related** | When Ripple is uninstalled |
| **Settings** | <ul><li>Alert thresholds.</li><li>The comment detail level.</li><li>The optional acceptance criteria field.</li><li>When the AI rule first connected.</li></ul> | When Ripple is uninstalled |
| **Field cache** | The IDs of your site's sprint, flag and story point fields | Refreshed daily; deleted when Ripple is uninstalled |
| **Secrets** | <ul><li>The shared secret that lets the optional Automation rule call Ripple.</li><li>For 10 minutes after an admin clicks **Download rule**, the filled-in rule file.</li></ul> | <ul><li>The download link stops working after 10 minutes, and the next download replaces the file.</li><li>An admin can rotate the secret at any time.</li><li>Both are deleted when Ripple is uninstalled.</li></ul> |

## Data Ripple writes into Jira

These become ordinary Jira data on your site. Your Jira permissions decide who can see them, and Jira's own retention applies.

- **Alert comments.** Ripple comments on the downstream work item and @mentions the person who created the dependency. It does this when the upstream work becomes at risk or late, and for high-impact AI verdicts. People who can see the comment may not be able to see the upstream project. So by default the comment names only the upstream work item key and the type of change. If an admin sets comment detail to **full**, the comment also includes the alert summary. Jira sends its usual notifications for these comments.
- **A follow marker.** Ripple sets an issue property named `ripple`, with the value `{"followed": "true"}`, on each upstream work item it follows. The optional Automation rule uses it to find followed work. It doesn't say who follows the item or why. Ripple removes it when no dependency follows the item any more.
- **Issue links.** Ripple creates a link only when a person clicks **Follow (blocked by)** or **Follow (relates to)**, or confirms a link in the Ripple agent.
- **Sample work items.** Ripple creates these only when an admin clicks **Load sample program**, in projects that admin chooses. Their content is fictional.

## AI features (Atlassian Rovo)

Ripple's AI runs on Atlassian Rovo. Ripple doesn't use any other AI provider. We don't use your data to train AI models.

- **The Ripple agent.** When you chat with the Ripple agent in Rovo, Rovo processes your messages. The agent can call Ripple's actions, which return only work items you can browse. The two actions that change Jira, following work and creating a link, run only after you confirm.
- **Optional AI impact detection.** This is off until a Jira admin imports Ripple's Automation rule and turns it on. Once it is on, each comment on a followed work item starts the rule, which does three things:
  1. It asks Ripple which downstream work depends on the item, and what each one said it needs.
  2. It gives the comment, any changed fields and that list to the Ripple impact check agent in Rovo.
  3. It sends the agent's verdict back to Ripple. A verdict holds an impact level, a one-sentence reason and a quote from the change. Ripple stores it as an alert.

  Both calls between the rule and Ripple carry a secret that only the rule and Ripple know. The rule runs in your site's Jira Automation and uses your site's Rovo credits. Automation keeps its own audit log under your Jira settings.
- **Without the rule,** Ripple matches keywords inside the app to flag possible impacts, with no AI involved.

Atlassian's terms and policies cover how Rovo processes and keeps conversations and agent runs. See the [Atlassian Trust Center](https://www.atlassian.com/trust).

## MCP access (off by default)

Ripple also offers four read-only tools through Atlassian's MCP server: dependents, risk, recent upstream changes, and related work. These stay off until a site admin turns them on. Once they are on, a person can connect an AI tool of their choice to their Atlassian account. That tool then receives Ripple's results for work items the person can browse. You choose and control that tool, not us, and its own privacy terms apply.

## What we, the developer, receive

- **Nothing from the app itself.** Ripple's manifest declares no external network access, and the app has no backend of its own.
- **App logs.** Ripple writes short operational logs to Forge. These contain work item keys, internal dependency IDs, counts and error messages. If the Automation rule sends Ripple a malformed verdict, the log also holds the first 200 characters of what the rule sent, which can include text from a work item. Atlassian shows us logs from installed sites in the Forge developer console for 30 days. This access is on by default, and a site admin can turn it off in Atlassian Administration. We use logs only to find and fix problems.
- **Installation details.** Atlassian's developer console shows us basic information about installations, such as which sites have installed Ripple. If Ripple is listed on the Atlassian Marketplace, Atlassian may share more information with us under its Marketplace terms. We use it only to support the app.

## Data residency

Ripple uses only Atlassian-hosted compute and storage, and it sends no data outside Atlassian.

- **In scope:** everything listed under [Data Ripple stores](#data-ripple-stores). All of it is in Forge hosted storage. Atlassian keeps that storage in the same location as your Jira site and moves it if your site moves.
- **Out of scope:** none of the data Ripple stores. Atlassian handles the following under its own policies:
  - Forge may sometimes run Ripple's code in another location.
  - Forge app logs.
  - Rovo processing.

  Comments, links and issue properties that Ripple writes into Jira follow Jira's data residency.

## Retention and deletion

- **Removing a dependency** in the Ripple panel deletes the dependency and its followed-item records. It also removes the `ripple` marker from work items that nothing else follows. Alerts already raised for the dependency stay in the alert history.
- **Alerts, dismissed suggestions and settings** stay while Ripple is installed.
- **Uninstalling Ripple** soft-deletes everything Ripple stores. Atlassian deletes it permanently after its retention period, which the Forge documentation currently gives as 28 days. Reinstalling doesn't bring the data back. The comments, links and sample work items Ripple created stay in Jira as ordinary Jira data, and you can delete them in Jira. The `ripple` markers may also stay on followed work items. They say only `"followed": "true"`.
- **Closed Atlassian accounts.** If someone's Atlassian account is closed, Ripple keeps their account ID in its records until the related dependency is removed or Ripple is uninstalled.
- **App logs** are kept for 30 days.

## Your choices and requests

Your organization controls Ripple on its Jira site:

- Admins install and uninstall Ripple and set the comment detail level.
- Admins decide whether to connect the Automation rule and whether to turn on MCP access.
- Admins can turn off our access to app logs.
- Anyone can remove a dependency they created.

To ask about, correct or delete data Ripple holds about you, contact your site admin or us. Ripple's data lives on your site, so we'll usually work with your admin to handle the request.

## Security

- Ripple runs on Forge, Atlassian's app platform, which isolates each app and each installation.
- The Ripple panel, the admin page and the Ripple agent load data as the signed-in person. They show details only for work items that person can browse.
- Ripple's only inbound endpoint is the web trigger the Automation rule calls. It rejects any request without the shared secret.
- The link that downloads the filled-in rule file is random and expires after 10 minutes.

Ripple asks Jira for these permissions:

| Permission | Why |
|---|---|
| `read:jira-work` | Read work items, fields and links, and run JQL searches |
| `write:jira-work` | Post alert comments, set the `ripple` marker, and create issue links and sample work items |
| `read:jira-user` | Read the user details Jira returns with work items, such as account IDs, and check permissions |
| `storage:app` | Store Ripple's data in Forge hosted storage |

## Children

Ripple is a business tool for Jira users and is not directed at children.

## Changes to this policy

When this policy changes, we'll update this page and its effective date. We'll also note significant changes in Ripple's release notes or Marketplace listing.

## Contact

[DEVELOPER NAME]
[CONTACT EMAIL]

Atlassian's [privacy policy](https://www.atlassian.com/legal/privacy-policy) covers Jira, Rovo and the Forge platform.
