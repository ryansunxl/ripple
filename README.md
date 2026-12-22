# Ripple

Ripple tells a team when another team's Jira work changes in a way that threatens its plan. It works even before anyone has linked the tickets, and before the other team has written them. It is a Forge app for Jira with a Rovo agent, and it is an entry for Codegeist 2026.

- Product requirements: [docs/requirements.md](docs/requirements.md)
- Architecture, decisions, day-1 checks and build plan: [docs/architecture.md](docs/architecture.md)
- Privacy policy: [docs/privacy-policy.md](docs/privacy-policy.md)

## Setup

Prerequisites:

- **Node 24.** The repo pins it in `.nvmrc`. The Forge CLI needs Node `^22.23.4 || ^24.22.1 || >=26.12.1`, and Node 25 is not supported.
- **Forge CLI:** `npm install -g @forge/cli@latest` (tested with 16.1.0).
- **An Atlassian developer site with Rovo enabled.** You can create one at <https://go.atlassian.com/cloud-dev>.

Steps:

```bash
nvm use                      # Node 24
npm install

forge login                  # API token: https://id.atlassian.com/manage-profile/security/api-tokens
forge register               # gives the app a real id (replaces the placeholder in manifest.yml)
forge deploy -e development
forge install -e development --product jira --site <your-site>.atlassian.net

# Custom-entity indexes build after each deploy (at least 5 minutes). Wait until they're ACTIVE:
forge storage entities indexes list -e development
```

Then, in Jira:

1. Go to **Jira settings → Apps → Ripple** and **connect AI impact detection**:
   1. Click **Download rule**.
   2. Import the file in Global automation (⋯ → Import rules).
   3. Open the rule. In its **Use Rovo agent** step, choose **Ripple impact check** again (agent IDs differ on each site) and re-authenticate its Rovo connection. Save it and turn it on.

   Forge apps can't create Automation rules themselves, so Ripple hands you a ready-made one. Without it, anyone can still click **Ask Ripple to check** on a possible-impact alert.
2. *(Optional)* At the bottom of the same page, click **Load sample program**, choosing two projects. Follow the test script it shows.
3. *(Optional, MCP)* External MCP access is off by default. A site admin turns it on in Atlassian Administration → Apps → Sites → your site → Connected apps. The endpoint is `https://mcp.atlassian.com/forge/<appId>`.

## Development

```bash
npm test                    # unit tests and the end-to-end storyline test (in-memory fakes)
npm run typecheck           # tsc --noEmit, backend and UI Kit frontend
npm run validate:manifest   # the same manifest validator forge lint uses; works without login
npm run lint                # full forge lint (needs forge login)
npm run rule:template -- <export.json> --url <web trigger URL> --secret <secret>
                            # capture the importable Automation rule (docs/architecture.md §6.1)
forge tunnel                # run functions locally against your dev site
forge logs -e development
```

## Layout

| Path | What's in it |
|---|---|
| `src/domain/` | Pure logic with no Forge imports, all unit-tested: risk evaluation, alert decisions, keyword matching, verdict parsing, ADF, scope JQL, suggestion scoring |
| `src/services/` | Use cases written against two ports (`JiraPort`, `StorePort`): the evaluation engine, issue-event handling, AI verdicts, follow/unfollow and queries. `__tests__/storyline.test.ts` runs the whole demo story. |
| `src/infra/` | Forge adapters: Jira REST v3 (`@forge/api`), KVS custom entities (`@forge/kvs`), the verdict secret and web trigger URL |
| `src/handlers/` | Forge entry points: product-event trigger, daily scheduled trigger, verdict web trigger, UI resolvers, Rovo actions, sample-data loader |
| `src/frontend/` | UI Kit screens: the issue panel and the admin page |
| `resources/agent/prompt.md` | The Rovo agent's prompt |
| `manifest.yml` | Modules, functions, storage entities and scopes |

## Status

This is a scaffold. Nothing has been deployed yet: `forge register` and `forge deploy` need your login.

Checked offline:

- 51 tests pass.
- `tsc` is clean.
- `manifest.yml` passes Forge's manifest validator.
- Forge's client-side linters report no errors or warnings.

Still to check on a real site (see the day-1 checks in [docs/architecture.md](docs/architecture.md#10-day-1-checks-gono-go)):

- The issue-link direction for "is blocked by", which is marked `VERIFY` in `src/infra/jira.ts`.
- Whether the `rippleFollowed` alias works in Automation JQL (S5).
- How the UI looks; it hasn't been seen running yet.
- `app.rovo` metadata. It is required for `rovo:mcp` from 2027-01-05, but the current CLI schema rejects it. There is a TODO in `manifest.yml`.
