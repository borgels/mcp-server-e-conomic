# Gateway Contract

`mcp-server-e-conomic/gateway` is the supported package export for embedding
hosts (for example a gateway that filters tools by role and logs every call)
that need to wrap e-conomic without copying connector logic.

The gateway exports:

- `economicGatewayTools`: stable unprefixed tool definitions with name, title,
  description, risk level, default enablement, and JSON input schema.
  `check_connection`, `company_context`, `key_figures`,
  `overdue_by_customer` and `bills_due`, whose answer the
  server composes itself, also have `outputSchema`: the fixed form of their
  `structuredContent` (JSON Schema with an object root; amounts as numbers in
  the base currency rounded to two decimals, dates as ISO 8601, a value
  e-conomic did not give as `null`). A host can list the form and check each
  answer against it. The tools that pass e-conomic's records on as they are
  have none.
- `economicToolCatalog`: the same tools as a frozen catalog
  (`GatewayToolCatalogEntry[]`), generated from the tool table. Each entry has
  `upstream`: every e-conomic request the tool may make, as
  `{ access, method, path, serviceId, resource }` (`path` relative to the REST
  base URL, or to the OpenAPI base URL including the service path). For a
  narrow read tool, `upstream` is exactly what its enforced target list allows,
  and a test checks that every request any tool makes is declared there.
  Entries carry `outputSchema` where the tool definition does.
  e-conomic additions: `broad` (true only for `get_entity`), `defaultRead` and
  `module` (the add-on module a tool belongs to: `project`, `dimension` or
  `subscription`).
  A tool that puts a file into e-conomic (`attach_voucher_file`,
  `attach_sales_invoice_file`) carries a `file` mark, in its definition and
  its catalog entry: `{ field, nameField?, typeField?, maxBytes, types }`.
  `field` is the input field that takes the file as standard base64,
  `nameField` and `typeField` the fields for its name and MIME type, `maxBytes`
  the largest file (decoded) and `types` the accepted types by short name
  (`pdf`, `jpeg`, `png`). A host can fill the fields itself, for example with a
  file it copies from another system; the server checks the file again (strict
  base64, the size before anything is decoded, the type by its first bytes).
- `economicServiceCatalog`: the frozen service catalog: services, their
  resources, and every allowlisted endpoint with `access: 'read' | 'write'`.
- `resolveEconomicReadTarget(tool, input)`: what a read call will read, with
  the same checks `callTool` applies before sending anything. Useful for
  logging the target of a call.
- `resolveEconomicChange(tool, input)`: what a write call will change, for a
  host that logs a change before it is sent: `{ tool, action, record,
  booking, values }`. Each write tool's catalog entry carries
  `change: { action, record, logFields }` and `booking`; every log field
  has one type (`recordNumber`, `numberList`, `amount`, `quantity`,
  `date`, `currency`, `accountingYear`, `enum`), and `values` holds
  only the fields whose input has that type, plus `lineCount` for tools with
  lines. A name or free text never reaches `values`; free-text identifiers
  such as a supplier's own invoice number are not log fields.
- `createEconomicGateway(options)`: a factory taking `appSecretToken`
  (required outside contract mode), an optional single-tenant
  `agreementGrantToken`, optional base URLs, timeout, `fetchImpl`,
  `contractMode`, `enableWrites`, `policy` (the host policy, below) and
  `fileLinks` (file links, below).
- `gateway.callTool(name, input, context?)` with
  `context = { caller?, requestId?, credentials?: { agreementGrantToken } }`.
  A multi-tenant host passes each company's agreement grant token per call.
  When `credentials` is present it is the only source of the token for that
  call.
- `gateway.openFile(tool, ids, context?)`: opens a PDF a link was made for
  (see "File links" below), as a stream.
- `EconomicGateway`: the type of a gateway instance.

### File links

A PDF is never put in an answer as bytes when the host gives a `fileLinks`
hook. `get_document` (with `number` and `pdf: true`) and `document_inbox`
(with `number`) read the record first, then call
`fileLinks({ tool, ids, fileName, contentType })` with the file's ids only
(`{ document, number }`, where `document` is `attached`, `booked-invoice` or
`draft-invoice`) and answer with
`{ fileName, contentType, url, expiresAt }`: the host's short-lived https link,
which the person opens in the browser. When the link is opened, the host calls
`gateway.openFile(tool, ids, context)` with the same tool and ids and the
call's credentials. The tool must be offered on the instance (the host
policy applies), and the ids must be exactly the ones the tool gave. The
answer is `{ ok: true, body, fileName, contentType, sizeBytes? }`, where
`body` streams the PDF from e-conomic as it arrives (nothing is kept, and a
stream that holds a credential is stopped), or `{ ok: false, result }` with an
error result in the same form as `callTool`'s. The file name is a fixed word and
the number (`bilag-6001.pdf`, `faktura-70001.pdf`, `fakturakladde-7.pdf`),
never a value from e-conomic. A link that is not https with an ISO 8601 expiry,
or an error from the hook, is refused with `FILE_LINK_REFUSED`. Without a hook
the two tools answer as before, with the PDF as base64 (at most 4 MB).

The embedded gateway never reads `ECONOMIC_*` environment variables
(credentials, base URLs, timeout, write and policy flags); those configure the
standalone server only. Token values are redacted by a redactor owned by the
gateway instance (and per call for a per-call token), not by process-wide
state. Errors, including upstream HTTP failures, are returned as `isError`
results with a redacted message. When e-conomic answered with an HTTP error
(or a redirect, which is refused), the error result also has
`failure: { httpStatus, requestId? }`: the status, and e-conomic's request id
from a response header (`REQUEST_ID_HEADERS` in `src/errors.ts`) only when it
is a hex id of 8 to 64 characters (one run of hex digits, or groups of four or
more joined by single hyphens, as in a UUID), does not hold the shape of a
personal number and shares no piece with a credential. A host can count
failures from it without reading their text. Never the response body (nor its
`logId`), the vendor's error code or message.

Add-on modules. Projects, dimensions and subscriptions are add-on modules that
many agreements do not have. When e-conomic refuses a request for a module's
data (HTTP 403), the gateway reads the agreement (`GET /self`) and answers
`The Project module is not enabled for this agreement in e-conomic. ...`
with `missingModule: 'project' | 'dimension' | 'subscription'` on the error
result, when that answer shows both of these:

- the module is not in the agreement's `modules`, by its number (4, 14 and
  74) or its name;
- the app's roles in the grant (`application.requiredRoles`) include one that
  reaches the resource of each request e-conomic refused, so the roles are
  not the reason for the refusal. The roles are the ones e-conomic's OpenAPI
  documents name per resource (`src/economic/app-roles.ts`):

  | Resource | Roles that reach it |
  |---|---|
  | Projects, time, mileage, activities, cost types | `SuperUser`, `ProjectEmployee` |
  | Employees and employee groups | `SuperUser`, `Sales` |
  | Subscriptions, subscribers, subscription lines | `SuperUser`, `Sales` |
  | Dimensions, their values and distributions | all four roles |
  | Dimensions on draft and booked entries, accounts, budget figures | `SuperUser`, `Bookkeeping` |
  | Dimensions on sales document lines and booked invoice lines | `SuperUser`, `Sales` |
  | Classic REST `departments` | `SuperUser`, `Bookkeeping`, `Sales` |
  | Classic REST `departmental-distributions` | `SuperUser`, `Bookkeeping` |

  So `set_entry_dimensions` on a draft entry goes by the bookkeeping role and
  on a sales document line by the sales role. A test holds the table to the
  roles of every operation in the three documents
  (`test/fixtures/economic-app-roles.json`, written by
  `npm run fixture:app-roles`); the two REST rows are from e-conomic's
  [table of roles](https://www.e-conomic.com/developer/permissions).

A host can answer in its own words from the marker, and can tell a missing
module from a refused access and from a failure; `failure` still carries
e-conomic's status. In every other case e-conomic's own error stands and
nothing is marked: any status other than 403 (an outage with a 5xx, a record
that does not exist, an input e-conomic does not accept, a refused access
with a 401), roles that do not reach the refused resource, a refusal of
something outside the module, and a `/self` that cannot be read (a timeout
included), does not say which roles the app has, or has a list of modules
with an entry that names no module. e-conomic's
documentation names no status for a missing module; it says a 403 "depends on
the roles asked for when the grant was issued", and 403 is the status seen
for a missing module, so that is the only one asked about. This covers the
tools whose catalog entry has `module`, and `search_entities` and
`get_entity` when they read a module's data (the classic REST `departments`
and `departmental-distributions` count as dimensions). Employees and employee
groups also exist without the Project module, so `upsert_employee` has no
`module` in the catalog, although a refusal of it is marked.

Read gateway tools. Each narrow tool reads only its listed targets; the first
is the default. Anything else is refused before a request is sent.

| Tool | Reads (`serviceId:resource`) |
| --- | --- |
| `check_connection` | `rest:self` (returns only `{ connected: true }`) |
| `company_context` | `rest:self`, filtered to company name, address, CVR/VAT number, agreement number and type, modules, base currency and international ledger |
| `search_entities` | `rest:customers`, `rest:suppliers`, `rest:products`, `rest:accounts`, `projects:Projects` |
| `customer_overview` | `customers:Customers`, `customers:Contacts`, `customers:DeliveryLocations`, `rest:customers`, `rest:customer-groups` |
| `supplier_overview` | `rest:suppliers`, `rest:supplier-groups`, `suppliers:Contacts`, `suppliers:Groups` |
| `product_overview` | `products:products`, `products:productgroups`, `products:pricegroups`, `products:salespriceincurrencies`, `rest:products`, `rest:product-groups`, `rest:units` |
| `key_figures` | Sums only, for whole accounting periods as e-conomic defines them, compared with the same dates twelve months earlier (see below): turnover, gross profit, contribution margin, result before depreciation, operating result, result before tax and result (summed per key figure code from the totals per account); cash, receivables, supplier debt and VAT owed (current balances); unpaid and overdue invoices; the base currency's code; for one period (or with `byPeriod: true`) the turnover of each period of the year so far with the same dates a year earlier (`byPeriod`). No account, entry, customer or supplier |
| `overdue_by_customer` | `rest:invoices/overdue` (every page, at most 20 of 1000) and `rest:self` (base currency). Sums only, per customer: customer number, name (recipient name on the newest overdue invoice), remainder in the base currency, invoice count, oldest due date and days overdue (to today in Denmark), largest first; `byAge` sums every overdue invoice by days since its own due date (1-30, 31-60, 61-90, over 90) and `ageUnknown` those without a due date; `limit` 1-50 (default 10) caps the list, `totals` cover all customers; `complete: false` when the page limit stopped the reading; invoices without a base-currency remainder are left out and counted in `notInBaseCurrency`. No invoice lines, texts or addresses |
| `bills_due` | `booked-entries:booked-entries` (filtered on supplier, unpaid remainder and due date; every page, at most 20), `rest:suppliers` (the names of the suppliers listed) and `rest:self` (base currency). Sums only: what is left to pay in the base currency per day for every day from `fromDate` (default today in Denmark) to `toDate` (default the Sunday that ends that week, at most 31 days), and the largest bills with supplier number, supplier name, amount and due date; `limit` 1-50 (default 10) caps the list, `totals` cover every bill; `complete: false` when the page limit stopped the reading; a part-paid bill in another currency is left out and counted in `notInBaseCurrency`. No entry text, voucher, account or payment details |
| `report_data` | `accounts:Accounts`, `accounts:KeyFigureCodes`, `accounts:TotalIntervals`, `rest:accounts`, `rest:accounting-years`, `accounting-years:AccountingYears`, `accounting-years:accountingYears/periods`, `budgets:budget-figures`; with `rest:accounting-years`, `number` (the year) and `totals: true`, the totals per account for the year or a `period` |
| `quote_overview` | `rest:quotes/drafts`, `rest:quotes/sent`, `rest:quotes/archived` (one quote by `number` includes its lines) |
| `order_overview` | `rest:orders/drafts`, `rest:orders/sent`, `rest:orders/archived` (one order by `number` includes its lines) |
| `invoice_overview` | `rest:invoices/booked`, `rest:invoices/unpaid`, `rest:invoices/overdue`, `rest:invoices/paid`, `rest:invoices/sent`, `rest:invoices/drafts` |
| `vat_overview` | `rest:vat-accounts` (VAT codes, rates and accounts), `rest:vat-types`, `rest:vat-zones`; with `rest:vat-types`, `number` and `reportSetups: true`, the VAT return fields of a VAT type. Read only: nothing is reported |
| `dimension_overview` | `dimensions:dimensions`, `dimensions:values`, `dimensions:distributions`, `dimensions:dimension-data/draft-entries`, `dimensions:dimension-data/sales-document-lines`, `dimensions:dimension-data/booked-entries`, `dimensions:dimension-data/booked-invoice-lines` (needs the dimension module) |
| `subscription_overview` | `subscriptions:Subscriptions`, `subscriptions:Subscribers`, `subscriptions:subscriptionlines` (needs the subscription module; a 401 is never turned into a module answer) |
| `project_overview` | `projects:Projects`, `projects:project-activities`, `projects:Activities/allowed` (query `employeeNumber`, `projectNumber`), `projects:Projects/allowed` (query `employeeNumber`), `projects:Mileages`, `projects:MileagePrices`, `projects:TimeEntryPrices`, `projects:ProjectGroups`, `projects:ProjectStatuses`, `projects:CostTypes`, `projects:Activities`, `projects:ActivityGroups`, `projects:Employees`, `projects:EmployeeGroups`, `projects:TimeEntries` (needs the project module) |
| `get_document` | `documents:AttachedDocuments`, `rest:invoices/booked`, `rest:invoices/drafts`; with `number` and `pdf: true` a link to the record's PDF (see File links), or the PDF as base64 (at most 4 MB) where the host gives no links |
| `document_inbox` | `documents:AttachedDocuments` filtered on no voucher number (`voucherNumber$eq:$null:`): the documents in e-conomic's inbox, a page at a time (`page`, `pageSize` 1-100, default 20); with `number`, a link to that document's PDF (refused when the document is on a voucher) |
| `accounting_entries` | `booked-entries:booked-entries`, `booked-entries:booked-entries/matched-pairs`, `journals:draft-entries` |
| `get_entity` | **Broad** (`broad: true`): one record from any read endpoint in the service catalog, by `serviceId`/`resource`/`number` or a self URL. Give it only to callers that may read all of the agreement's data. |

`key_figures` follows the agreement's own accounting years and periods, read
from e-conomic on every call (`GET /accounting-years` and
`/accounting-years/{year}/periods`); an accounting year need not be a calendar
year or twelve months long (the first may be up to 18 months and begin on any
day). The span is whole periods: `fromDate` (the first day of a period) and
`toDate` (the last day of a period), a whole `accountingYear`, or one `period`
of it. It may cross a change of year and be at most 24 periods. Without input
it runs from the first day of the accounting year that holds the latest
finished period to that period's last day, so the month in progress is left
out unless asked for. The comparison is the same dates twelve months earlier
(the last day of a month becomes the last day of the same month), read from
whichever years and periods hold them. When it cannot be made cleanly,
`comparison` is `null` and `noComparison` says why: `notAskedFor`,
`beforeFirstAccountingYear`, `longerThanTwelveMonths` or `periodsDoNotMatch`.
`changePercent` is `null` for a figure whose earlier value is zero or negative,
and for every figure while a period in the span has not ended
(`period.includesUnfinishedPeriod`). Totals are read per year when a whole year
lies in the span, else per period, at most four at a time; nothing is kept
between calls. Only booked entries count.

Write gateway tools, disabled by default:

| Tool | Risk | What it does |
| --- | --- | --- |
| `create_draft_invoice` | write | Draft sales invoice (not booked, not sent) |
| `update_draft_invoice` | write | Changes a draft invoice: dates, terms, layout, reference, notes, or all its lines (read-merge-write; not booked, not sent) |
| `create_credit_note_draft` | write | A draft invoice that credits a booked invoice (all lines or the chosen ones, at negative quantities); book it with `book_invoice` |
| `create_draft_quote`, `create_draft_order` | write | Draft quote or draft order, built like a draft invoice (not sent) |
| `update_draft_quote`, `update_draft_order` | write | Changes a draft quote or draft order that is neither sent nor archived: dates, currency (with `exchangeRate`, required when the currency changes), payment terms, recipient, reference, notes, or all its lines. Moves it to another customer only when `customerNumber` is given (read-merge-write; keeps its number, not sent) |
| `upgrade_quote`, `upgrade_order` | write | Turns a draft quote into a draft order or draft invoice, or a draft order into a draft invoice, with e-conomic's upgrade template (not booked, not sent) |
| `attach_voucher_file` | write | Attaches a PDF, JPEG or PNG (at most 9 MB, type read from its first bytes; `contentType` is optional and checked against it) to a voucher by voucher number and accounting year (documentsapi). Optional `fileName`. Fails when the voucher already has a document, unless `onConflict: merge`. The file and its name are never logged |
| `attach_sales_invoice_file` | write | Attaches a PDF (at most 9 MB, type read from its first bytes) to a draft invoice (`POST /invoices/drafts/{n}/attachment/file`); e-conomic sends it with the invoice. Optional `fileName`. The file and its name are never logged |
| `set_entry_dimensions` | write | Sets a dimension value on a draft journal entry or a draft sales document line (adds it or changes it); dimensions and values themselves are not created or deleted |
| `add_subscriber` | write | Adds a customer to a subscription from a start date (needs the subscription module) |
| `end_subscriber` | write | Sets the last day a subscriber can be invoiced (`expiryDate`); nothing is deleted |
| `upsert_customer`, `upsert_product`, `upsert_project` | write | Master data, read-merge-write |
| `create_time_entry` | write | Project time |
| `update_time_entry` | write | Changes a time entry that is not approved (date, hours, activity, project, note), read-merge-write |
| `create_mileage_entry` | write | A trip in kilometres on a project |
| `approve_time_entries` | write, booking | Approves time entries, which books their cost on the project (no API undo) |
| `upsert_supplier` | write | Supplier master data; bank fields are refused |
| `upsert_employee` | write | Projects add-on employee |
| `upsert_account` | destructive | Chart of accounts. Always refused by the gateway's fence (below) |
| `create_journal_entries` | write | One voucher with draft lines in a journal (kassekladde): ledger lines and supplier invoices. Not booked |
| `register_payment` | write | A customer or supplier payment as a draft journal line. Not booked; records the payment, does not move money |
| `book_journal` | write, booking | Books every draft entry of one journal (max 100). The caller gives the number of entries (`entryCount`); when the journal holds another number, nothing is booked. Exactly the entries read and checked are booked, through `bookdraftentries`, with the same guardrails as `book_journal_entries`. Log values: the journal number and the number of entries |
| `book_journal_entries` | write, booking | Books explicit draft entries (by entry or voucher numbers, max 25) with the booking guardrails: entries must exist in the journal; vouchers need an attached document unless `requireVoucher: false` |
| `book_invoice` | write, booking | Books a draft invoice (`POST /invoices/booked`, `sendBy: none`: never sent electronically) |
| `match_open_items` | write, booking | Matches booked open items (no API undo) |
| `delete_journal_entry` | write | Deletes one draft entry (not booked) from a journal: it must be found as a draft entry of that journal |
| `delete_draft_invoice` | write | Deletes a draft invoice (a draft is neither booked nor sent) |
| `delete_draft_quote`, `delete_draft_order` | write | Deletes a draft quote or draft order that is neither sent nor archived |
| `delete_time_entry` | write | Deletes a time entry that is neither approved nor reconciled (invoiced) |
| `register_payments`, `create_journal_vouchers`, `upsert_products`, `upsert_customers`, `create_time_entries` | write, batch | Many rows of `register_payment`, `create_journal_entries` (one voucher per row), `upsert_product`, `upsert_customer` or `create_time_entry` in one call (below) |

The delete tools read the record's status at e-conomic right before the
`DELETE`. When the record is not found as a draft, or the status cannot be
read (any other error, or an answer without a body), nothing is deleted.

Changes in batch (`src/batch.ts`): a batch tool takes `items`, 1 to 200 rows,
each with the input of its row tool, and runs every row as that tool. Every
row is checked before anything is sent: its fields against the row tool's
schema, and everything the row tool checks before its first request (run on a
client that sends nothing). One bad row and nothing is sent; the error names
the row (`items[3]`). Then the rows are sent one at a time, at most 4 at once:
e-conomic has no batch endpoint for these records that answers per row. After
a 401, 403 or 429 (on a row's write or on its read before the write) no more
rows are sent. The answer has `total`, `ok`,
`failed`, `unknown` and `items`, one outcome per row by its `index`: `ok`,
`failed` (certainly not written: refused before its write, its read before the
write failed, or e-conomic refused the write itself with a 4xx other than 408)
or `unknown` (a timeout or a broken connection on any of its requests, or a
3xx, 408 or 5xx on the write: it may have been written, so check it before
repeating it). The text says that
nothing changed only when every row failed, and only then is the result an
error, starting with e-conomic's own error text as one call would. The catalog
marks a batch tool with `batch: { itemsField: 'items', maxItems, rowTool,
itemLogFields }` (the row tool's `logFields`), and `resolveEconomicBatchChange`
returns each row's values, so a host can log every row before the call. For the
host's permission check a batch is one call to one tool.

In the embedding, one call is one change: there is no prepare/commit step,
because the host logs the change (`resolveEconomicChange`) before it calls.
The prepare and commit tools remain on the full MCP server surface.

The fence (`GATEWAY_FENCE`, exported): requests the gateway never sends,
whatever the host policy or the app's role at e-conomic. It is checked in the
HTTP client right before a request goes out, so a new tool cannot open one by
mistake: every `DELETE` except on the five draft paths in `GATEWAY_DELETABLE`
(a draft journal entry, a draft invoice, quote or order, and a time entry),
any path with a `delete`/`deletebulk` segment, and
writes to the company record (`/self`, including bank information, the user
and settings), anything with `bank` in the path, users, app roles, agreements
and settings, webhooks, any `PUT` under `/quotes` or `/orders` but on one
draft (`/quotes/drafts/{n}`, `/orders/drafts/{n}`) and any `PATCH` there,
the whole-journal booking paths (`/book`,
`bookWithDateInterval`, which book whatever the journal holds when e-conomic
runs them; `book_journal` and `book_journal_entries` book checked entries
through `bookdraftentries`),
accounting years and the chart of accounts (`/accounts`). Write tools accept
only the fields in their schema; nothing is passed through to e-conomic. The
credential headers are set by the client and cannot be given with a request,
and both tokens are redacted from every error and every answer.

Host policy (`policy` option, `EconomicHostPolicy`; every field optional,
checked at creation, applies in contract mode too):

```ts
const gateway = createEconomicGateway({
  appSecretToken,
  policy: {
    enableWrites: true,               // write tools may run (default false)
    allowBooking: true,               // booking tools may run (default false; needs enableWrites)
    disabledTools: ['upsert_account'],// not listed in gateway.tools, refused by callTool
    // allowedTools: [...],           // allow-list: only these tools are offered
  },
});
```

Unknown tool names, an empty `allowedTools`, `allowBooking` without writes,
and `enableWrites` given both as an option and in `policy` with different
values all throw. `gateway.policy` is the resolved policy. In contract mode
write tools are refused unless writes are enabled, as in live mode. The top-level
`enableWrites` option still works on its own.

What no policy turns on:

- **Bank details.** A write whose input or body carries a bank field is
  refused before anything is sent: `bankAccount`, `remittanceAdvice`
  (creditor id, payment type), `paymentDetails` (FI/giro numbers, OCR lines),
  `bankInformation`, and keys naming IBAN, SWIFT/BIC, giro, sort code or
  registration number. A supplier update keeps the current bank details
  unchanged (read-merge-write) and is refused if any would change. Writes to
  the company record (`/self`) are denied by the built-in policy. The
  standalone server's `economic_call_endpoint` and
  `economic_commit_prepared_operation` apply the same guard.
- **Deletion.** Only the five delete tools send `DELETE`, each on its one
  draft endpoint, after reading the record's status. Booked or sent records,
  customers, suppliers, products, accounts and everything else cannot be
  deleted; the built-in policy allows only POST, PUT and PATCH otherwise.
- **Other booking paths.** The whole-journal booking paths, VAT and webhooks stay
  denied by the built-in write policy; the booking tools are allowed only on
  their exact endpoint.

Every successful result has one text block: a short summary line (for example
`search_entities: 25 of 112 records from rest:customers. More pages are available.`),
a blank line, and then `structuredContent` serialized as compact JSON, as the
MCP specification recommends for tools that return structured content. Many
clients, Claude among them, read only the text block. The JSON is exactly
`structuredContent`: bank details, user data and other fields the gateway
removes are absent from both. Error results have only the text (and `failure`, see above).

For review automation without live e-conomic credentials, set
`contractMode: true` when creating the gateway:

```ts
import { createEconomicGateway } from 'mcp-server-e-conomic/gateway';

const gateway = createEconomicGateway({ contractMode: true });
const result = await gateway.callTool('customer_overview', { number: 1001 });
```

A multi-tenant host:

```ts
const gateway = createEconomicGateway({ appSecretToken: process.env.APP_SECRET });
const result = await gateway.callTool('invoice_overview', { resource: 'invoices/overdue' }, {
  requestId,
  credentials: { agreementGrantToken: tokenForThisCompany },
});
```

Contract mode is deterministic, performs no network calls, and returns fixture
customers, products, accounts, company context, and pagination metadata. It
applies the same target checks as live mode. It is intended for review and
demo tests only; production connectors should use real e-conomic credentials
or e-conomic's documented `demo` tokens for live GET-only smoke tests.

### Installing without the npm registry

The package is not published to npm yet. To embed a pinned commit without
running its build on the consumer side, pack it once and install the tarball:

```sh
git clone https://github.com/borgels/mcp-server-e-conomic && cd mcp-server-e-conomic
git checkout <commit>
npm ci && npm pack            # prepack runs typecheck, tests and build
# in the consuming project:
npm install --ignore-scripts /path/to/mcp-server-e-conomic-<version>.tgz
```

The tarball contains `dist`, and the package has no install scripts, so the
consumer installs only the runtime dependencies.
