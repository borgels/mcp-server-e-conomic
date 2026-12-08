# mcp-server-e-conomic

A [Model Context Protocol](https://modelcontextprotocol.io) server for Visma e-conomic, the Danish accounting system. It lets Claude, or any other MCP-capable assistant, answer questions about customers, suppliers, products, invoices, the ledger and projects, and, when changes are turned on, do everyday bookkeeping: customers and products, draft invoices and quotes, journal entries, payment registrations and time on projects.

> **Disclaimer:** This is an independent, unofficial project. It is not developed,
> endorsed or supported by Visma e-conomic. "Visma", "e-conomic", and the e-conomic
> APIs are referenced only to describe what this server talks to. You need your own
> e-conomic credentials, and use of the e-conomic APIs is subject to
> Visma/e-conomic's own terms.

- **Reads by default.** Changes need an explicit opt-in, a write policy, and two steps: the assistant prepares a change, shows it, and commits it with a reason.
- **Curated tools first, the rest of the API when needed.** Tools for common accounting work, plus an endpoint caller limited to the known e-conomic API catalog.
- **Built to be run for others.** Credentials never come from tool arguments, are kept out of errors, logs and results, and a host can embed the tools and act for the person asking.

## What you can ask

The answers below are shortened. The company, customers and numbers are made up.

**"Which customers owe us money, and how much is overdue?"**
> 18 customers owe 412,300.00 kr. in total, 96,500.00 kr. of it overdue. Harbour Foods owes the most overdue (38,000.00 kr. across 3 invoices).

Uses `economic_get_customer_overview`.

**"What did we spend on marketing this quarter compared to last year?"**
> 184,600.00 kr. so far this quarter on the marketing accounts, against 151,200.00 kr. in the same quarter last year.

Uses `economic_get_accounting_entries`.

**"Make a draft invoice for Bluebell Cafés: 12 hours of installation at 850 kr."**
> Here is the draft: 12 hours at 850.00 kr., 12,750.00 kr. incl. VAT. Confirm it, and it is created as a draft; nothing is booked or sent.

Uses `economic_prepare_sales_document` and `economic_commit_prepared_operation`.

**"Help me reconcile the bank account for November."**
> Of 64 entries on the bank account in November, 61 match an invoice or bill on amount and date. 3 need a look: 4,250.00 kr. from an unknown sender, and two that may be part payments.

Uses `economic_reconcile_open_items`.

**"Register 7.5 hours for Jonas on the Harbour Lofts project today."**
> Here is the time entry: 7.5 hours, Jonas Lund, project Harbour Lofts, activity Installation. Confirm it to register.

Uses `economic_prepare_time_entry` and `economic_commit_prepared_operation`.

## What it covers

| Area | What the assistant can do |
|---|---|
| Customers, suppliers, products | Read and overviews; create and change customers, products and product groups |
| Sales | Read quotes, orders and invoices; prepare drafts; attach a file to an invoice |
| Bookkeeping | Ledger entries, reports, reconciling open items; journal entries, payment registrations, attaching a voucher file |
| Projects | Projects, project groups, employees and time entries (Projects add-on) |
| The rest of the API | Discovery of resources and schemas, and a validated caller for allowlisted endpoints |

Every tool, and how the write policy works, is in [docs/tools.md](docs/tools.md).

## Quick start

Requires Node.js 22 or later and e-conomic credentials: an App Secret Token and an Agreement Grant Token. [docs/configuration.md](docs/configuration.md#getting-real-credentials) explains how to get them; both can be `demo` for e-conomic's read-only demo agreement. Build from source:

```bash
git clone https://github.com/borgels/mcp-server-e-conomic.git
cd mcp-server-e-conomic
npm ci
npm run build
# the stdio server is then: node dist/transports/stdio.js
```

Claude Code:

```bash
claude mcp add e-conomic   --env ECONOMIC_APP_SECRET_TOKEN=<app secret token>   --env ECONOMIC_AGREEMENT_GRANT_TOKEN=<agreement grant token>   -- node /path/to/mcp-server-e-conomic/dist/transports/stdio.js
```

Claude Desktop (`claude_desktop_config.json`), Cursor, or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "e-conomic": {
      "command": "node",
      "args": ["/path/to/mcp-server-e-conomic/dist/transports/stdio.js"],
      "env": {
        "ECONOMIC_APP_SECRET_TOKEN": "<app secret token>",
        "ECONOMIC_AGREEMENT_GRANT_TOKEN": "<agreement grant token>"
      }
    }
  }
}
```

Changes need `ECONOMIC_ENABLE_WRITES=true` and a policy file ([docs/tools.md](docs/tools.md#write-policy)). The HTTP transport is described in [docs/configuration.md](docs/configuration.md#optional-http-server).

## Security in short

- Every caller acts with the rights of the one e-conomic agreement the tokens give access to. Choose the app's roles narrowly, and put per-user access control in a gateway in front of the server.
- Credentials are read only from the server environment, never from tool arguments, and are redacted from errors, logs and results.
- Every change is prepared, signed by the server and committed separately, checked against the write policy again at commit, and written to the audit log.
- Text from e-conomic can be written by anyone with access to it, so treat it as untrusted input. Customers, suppliers and entries contain personal data, which reaches the language model your client uses.

The security model and audit are in [docs/security.md](docs/security.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

- [docs/tools.md](docs/tools.md): scope, every tool, and the write policy.
- [docs/configuration.md](docs/configuration.md): credentials, client configuration and the HTTP server.
- [docs/security.md](docs/security.md): security model and audit.
- [docs/embedding.md](docs/embedding.md): the gateway contract for running the tools inside your own application (`./gateway`), and installing without the npm registry.
- [docs/development.md](docs/development.md): checks, live smoke tests and API sources.
- [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.
- **Earlier versions:** versions released before 0.24.0 were licensed under Apache-2.0 and remain so.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them. See also [NOTICE](NOTICE).
