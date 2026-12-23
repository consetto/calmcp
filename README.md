# calmcp: SAP Cloud ALM MCP Server (CALM MCP)

<p align="center">
  <a href="https://www.consetto.com/en/calm-mcp/"><img src="https://raw.githubusercontent.com/consetto/calmcp/main/docs/assets/calmcp-logo.svg" alt="CALMCP, the MCP server for SAP Cloud ALM" width="380"></a>
</p>

<p align="center"><strong>Ask your AI assistant about your SAP projects, and get answers you can rely on.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@consetto/calmcp"><img src="https://img.shields.io/npm/v/@consetto/calmcp" alt="npm version"></a>
  <a href="https://github.com/consetto/calmcp/actions/workflows/ci.yml"><img src="https://github.com/consetto/calmcp/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@consetto/calmcp" alt="Node.js version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@consetto/calmcp" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://www.consetto.com/en/calm-mcp/">Website</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-ask-sap-cloud-alm">What you can ask</a> ·
  <a href="#what-keeps-it-safe">Safety</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#contributing">Contributing</a>
</p>

calmcp is an open-source **MCP server for SAP Cloud ALM** (CALM). It connects AI assistants to your
Cloud ALM tenant through the [Model Context Protocol](https://modelcontextprotocol.io) (MCP).
Claude, ChatGPT, GitHub Copilot, Microsoft Copilot Studio, Gemini, Cursor and other MCP clients can
then answer questions about your requirements, user stories, defects, features, test cases,
documents and processes. When you allow it, they can also create objects and change features and
tasks.

It is read-only by default, and it never deletes anything.

## What you can ask SAP Cloud ALM

- *"How many open defects are there per project?"*
- *"Which user stories in Sprint 5 are still open, and who owns them?"*
- *"Which features of project S4 Transformation are in testing?"*
- *"Create a user story for the credit check in project S4 Transformation."* (with write access)
- *"Set this defect to done and move it to Sprint 6."* (with update access)

The assistant turns the question into a tool call. "How many user stories do we have?" becomes:

```json
calm_analytics({ "provider": "Tasks", "filter": "typeID eq 'CALMUS'", "count_only": true })
```

The answer is one number, and it says how the number was reached (shortened):

```json
{ "total": 26, "complete": true, "unit": "entities",
  "note": "Analytics is a daily snapshot, so it may differ from a live read of the same records." }
```

More in [worked examples](docs/tools.md#worked-examples).

## Quick start

| You want | Do this |
| --- | --- |
| **Claude Desktop** on your computer | Download `calmcp-<version>.mcpb` from the [latest release](https://github.com/consetto/calmcp/releases/latest), double-click it and enter the details of your service key. [Details](docs/installation.md#install-in-claude-desktop-one-click-mcpb) |
| **Claude Code, Codex, Cursor, VS Code** or another local client | Run the command below. [Details](docs/installation.md#install-with-npx-any-local-mcp-client) |
| **Your team, claude.ai or Copilot Studio** | Deploy calmcp to SAP BTP, where every user signs in with their BTP user. [Deploy](docs/deploy-btp.md), [Copilot Studio](docs/copilot-studio.md) |
| **To try it without a tenant** | Use the free sandbox of the SAP Business Accelerator Hub: set `CALM_SANDBOX=true` and `CALM_API_KEY`. [Configuration](docs/configuration.md) |

```bash
npx -y @consetto/calmcp setup
```

You need [Node.js 22.19](https://nodejs.org) or later and a service key of the *SAP Cloud ALM API*
service instance, the JSON file you get from SAP BTP. `setup` checks the key against Cloud ALM,
saves it so that only you can read it, and offers to add calmcp to the MCP clients it finds. If
something does not work later, `npx -y @consetto/calmcp doctor` checks each step.

## How the Cloud ALM MCP server works

```mermaid
flowchart LR
  U["You"] --> A["AI assistant<br/>(MCP client)"]
  A -->|"on your computer<br/>(stdio)"| C["calmcp"]
  A -->|"on SAP BTP<br/>(HTTP, sign-in)"| C
  C -->|"reads"| API["SAP Cloud ALM<br/>public APIs"]
  C -.->|"creates and changes,<br/>only if switched on"| API
```

Four read tools and two optional write tools cover [16 of Cloud ALM's public APIs](docs/API_VERSIONS.md):

| Tool | What it does | Available |
| --- | --- | --- |
| `calm_list` | Lists and counts tasks (requirements, user stories, defects, ...), projects, features, documents, test cases, process nodes, library entries and more | always |
| `calm_get` | Reads one object by its id | always |
| `calm_analytics` | Counts and breaks down across all projects | always |
| `calm_resources` | Tells the assistant what it can ask for: resources, fields, codes, recipes | always |
| `calm_create` | Creates documents, features, tasks, comments, library entries and links | `CALM_WRITE_ENABLED=true` |
| `calm_update` | Changes fields of features and tasks, and the tags of tasks | `CALM_UPDATE_ENABLED=true` |

[Tools in detail](docs/tools.md) covers counting, response size, errors and the services behind
each tool.

## What keeps it safe

**Answers you can rely on.** A wrong answer that looks right is worse than an error.

- A filter, field or parameter that calmcp cannot apply is refused, not ignored. When Cloud ALM
  itself may have dropped a filter, the count says so.
- A result that is too large is held back with a summary, not cut off in the middle.
- A count says whether it is complete.

**Changes only when you allow them.**

- Creating and changing are two separate switches, both off by default. There is no delete.
- A change of fields is refused when the object changed since the assistant read it, and when it
  would remove an image from a description without naming it.
- A write that may have reached Cloud ALM is never sent twice. When the outcome is unknown, the
  answer says so.
- Every write is logged, on SAP BTP with the user who signed in.

**Access you control.**

- On SAP BTP, users sign in with XSUAA. Role collections decide who may only read, and who may also
  create and change.
- Everyone who uses the same deployment sees the same Cloud ALM data: what the scopes of its service
  key allow. Cloud ALM offers no access per user for its APIs.

Read [Creating and changing objects](docs/write-access.md) before you switch on write or update
access, and [SECURITY.md](SECURITY.md) to report a security issue.

<a id="deploy-to-sap-btp-cloud-foundry"></a>

## Documentation

| Topic | Page |
| --- | --- |
| Install on your computer | [Installation](docs/installation.md) |
| Run it for a team | [Deploy to SAP BTP](docs/deploy-btp.md), [Copilot Studio](docs/copilot-studio.md), [upgrading an XSUAA deployment](docs/XSUAA-AUTH-UPGRADE.md) |
| Settings and Cloud ALM scopes | [Configuration](docs/configuration.md) |
| Queries, counts, errors | [Tools in detail](docs/tools.md) |
| Write and update access | [Creating and changing objects](docs/write-access.md), [what the APIs can change](docs/UPDATES.md) |
| Work on calmcp | [Development](docs/development.md), [guide for contributors and agents](AGENTS.md), [API versions](docs/API_VERSIONS.md) |
| What changed, what is next | [Changelog](CHANGELOG.md), [roadmap](docs/ROADMAP.md) |

The part that talks to Cloud ALM is also available without the MCP server, as
[`@consetto/calm-client`](packages/calm-client/README.md).
[Enterprise Cloud Factory](https://github.com/consetto/enterprisecloudfactory), our open-source
software factory for SAP development, uses it.

## Versioning and stability

calmcp follows [semantic versioning](https://semver.org) from 1.0 on. A breaking change to any of
the following waits for the next major version; changes are listed in [CHANGELOG.md](CHANGELOG.md).

- Tool names, parameter names and their meaning; `resource` and `provider` names.
- Error codes and the error result shape (`error`, `retryable`, `status`, `message`, `hint`).
- The counting result (`total`, `groups`, `otherCount`, `complete`, `method`, `unit`, `stoppedBy`)
  and the `calm_create`/`calm_update` answers.
- Environment variables, CLI flags, XSUAA scope and role collection names.

Not covered:

- The wording of descriptions, server instructions, hints and messages, which is tuned for models
  and may change in any release.
- Resources SAP marks as beta (Test Plans).
- Changes SAP makes to Cloud ALM itself: a field or code SAP removes (for example the Fit/Gap
  sub-classifications) disappears from calmcp too, in a minor release, with a note in the changelog.

## Contributing

Questions, ideas and problems are welcome as an [issue](https://github.com/consetto/calmcp/issues).

For code, start with [Development](docs/development.md) and [AGENTS.md](AGENTS.md). Open the pull
request as a draft until it is finished and fill in the template. A change to a write needs a test
against a real tenant. `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` have to
pass.

## History

`calmcp` is my second SAP Cloud ALM MCP bridge. It succeeds an earlier
**Rust** implementation [sap-cloud-alm-mcp](https://github.com/consetto/sap-cloud-alm-odata-mcp) and reuses the knowledge of the Cloud ALM APIs, while taking a different technical direction.

The architecture is based on [`marianfoo's`](https://github.com/marianfoo) [`arc-1`](https://github.com/arc-mcp/arc-1) as reference architecture. See [docs/PREDECESSOR.md](docs/PREDECESSOR.md) for the project's lineage.

## License

MIT, see [LICENSE](LICENSE).

calmcp is not an SAP product. SAP and SAP Cloud ALM are trademarks of SAP SE.

## Disclaimer

This software is provided "as is", without warranty of any kind, express or implied.

### No Responsibility

The author(s) and contributor(s) of this tool assume no responsibility or liability for any damages,
losses, or consequences that may result from the use or misuse of this software. This includes, but
is not limited to:

- Any kind of data loss
- Any damage to systems, networks, or data
- Any legal consequences resulting from unauthorized or improper use
- Any business losses or operational disruptions
- Any security incidents or breaches
