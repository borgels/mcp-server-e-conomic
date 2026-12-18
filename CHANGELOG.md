# Changelog

## 0.35.0

- Files in and out the same way as the other servers: the shared
  `src/attachments.ts` (and `test/attachments.test.ts`) from the server
  template 0.10.0.
- `get_document` with `number` and `pdf: true` no longer puts the PDF in the
  answer when the host gives a `fileLinks` hook (new `./gateway` option): it
  reads the record, asks the host for a short-lived link with the file's ids
  only (`{ document, number }`) and answers with
  `{ fileName, contentType, url, expiresAt }`. The person opens the link; the
  host then calls the new `gateway.openFile(tool, ids, context)`, which streams
  the PDF from e-conomic as it arrives (nothing is kept; a stream that holds a
  credential is stopped). Without a hook the answer is the PDF as base64 (at
  most 4 MB), as before.
- New read tool `document_inbox`: the documents in e-conomic's inbox, i.e.
  attached documents without a voucher number (`GET /AttachedDocuments/paged`
  with the filter `voucherNumber$eq:$null:`), a page at a time (`page`,
  `pageSize`). With `number`, a link to that document's PDF (or base64 without
  a hook); a document that is on a voucher is refused.
- New write tool `attach_sales_invoice_file` in `./gateway`: attaches a PDF (at
  most 9 MB) to a draft invoice (`POST /invoices/drafts/{n}/attachment/file`,
  multipart), which e-conomic sends with the invoice. Logged by the draft
  invoice number only.
- `attach_voucher_file` checks the file with `decodeFileInput`: strict base64,
  the size before anything is decoded (9 MiB, the documents API's
  `x-max-file-upload-size-in-bytes`), and the type by its first bytes.
  `contentType` is now optional and, when given, must name the same type. New
  optional `fileName`; the name sent to e-conomic is made safe and always has
  the extension of the file's type. The standalone server's
  `economic_attach_voucher_file` and `economic_attach_sales_invoice_file` use
  the same check (the voucher tool's `contentType` no longer defaults to PDF).
- The two attach tools carry a `file` mark in `economicGatewayTools` and the
  catalog: `{ field, nameField?, typeField?, maxBytes, types }`, so a host can
  fill the file itself.
- No tool removes an attached document: the fence still refuses every DELETE
  but on drafts, and `deletebulk`.

## 0.34.0

- Every field in the input schema of the write tools (create, change, delete,
  book, match, and the batch tools' rows) has a short Danish `title`, also
  nested fields and the fields of lines, e.g. "Kundenummer", "Fakturadato",
  "Forfaldsdato" and "Beløb". A host can show it to the person instead of the
  field's key. The descriptions stay English for the AI; a field with fixed
  values explains each value in its description (`contentType` of
  `attach_voucher_file` now does too). Lines get a description of `quantity`.
  `test/field-titles.test.ts` fails when a write tool's field has no title.

## 0.33.1

- A read (GET) that e-conomic answers with 500, 502, 503 or 504, or whose
  connection breaks before an answer, is tried twice more after short pauses
  (300 ms and 1 s) before the error reaches the caller. A short outage at
  e-conomic no longer fails a tool that reads several resources (such as
  `company_context`, `key_figures`, `overdue_by_customer` or `bills_due`).
  A write (POST, PUT, PATCH, DELETE) is never sent twice, a timeout is not
  tried again, nothing is tried again once 5 seconds have passed since the
  read was first sent, and a Retry-After longer than 2 seconds is not waited
  for. The pauses can be set or turned off with the client option and
  `./gateway` option `readRetryDelaysMs` (`[]` turns them off).

## 0.33.0

- New read tool `bills_due`: which bills fall due. It reads the open supplier
  invoices from the booked entries (`GET /booked-entries` with a filter on
  supplier, remainder and due date, every page up to 20), the base currency
  (`GET /self`) and the names of the suppliers listed (`GET /suppliers`), and
  gives what is left to pay in the base currency per day for every day from
  `fromDate` (default today in Denmark) to `toDate` (default the Sunday that
  ends that week, at most 31 days), the largest bills (`limit`, default 10, at
  most 50) with supplier number, supplier name, amount and due date, and
  totals for every bill in the span. A bill in another currency counts at the
  amount booked in the base currency while nothing is paid on it; a part-paid
  one is left out and counted in `notInBaseCurrency`. Fixed `outputSchema`.
  No entry text, voucher, account or payment details.

## 0.32.0

- `key_figures` can also give the turnover of each accounting period of the
  year up to the last period asked for, each with the same dates twelve months
  earlier (`byPeriod`). It is given by default when the answer is for one
  period ("how did November go?") and can be asked for or left out with the
  new optional input `byPeriod`. Otherwise `byPeriod` is null. The tool's name
  is unchanged and existing input works as before; `outputSchema` has the new
  field.

## 0.31.0

- `overdue_by_customer` also gives what is overdue by age: `byAge` has four
  brackets of days since each invoice's own due date (1-30, 31-60, 61-90 and
  over 90) with the remainder in the base currency and the number of invoices,
  for every customer, also those beyond `limit`. An invoice without a due date
  is counted in `ageUnknown`. Every remainder is now rounded to the øre once per
  invoice before it is summed, so the brackets, `ageUnknown` and the customers
  add up to `totals` exactly. A credit note counts in the bracket of its own
  due date, so a bracket can be negative.
  Fixed `outputSchema`; the tool's name and input are unchanged.

## 0.30.0

- New read tool `overdue_by_customer`: who owes us money. It reads the overdue
  booked invoices (`GET /invoices/overdue`, every page up to 20 pages of 1000)
  and the base currency (`GET /self`), and gives per customer: customer
  number, name (the recipient name on the customer's newest overdue invoice),
  what is left to pay in the base currency (`remainderInBaseCurrency`, so
  partial payments are taken off), the number of overdue invoices, the oldest
  due date and the days since it, counted to today in Denmark. Sorted by the
  amount, largest first; `limit` (1-50, default 10) caps the list, and
  `totals` cover every customer. `complete` is false when the page limit
  stopped the reading. An invoice without a remainder in the base currency is
  left out of the sums and counted in `notInBaseCurrency`; nothing is
  converted. `currency` is null when e-conomic gives no base currency. Only
  sums per customer and the oldest due date: no invoice lines, texts or
  addresses. Fixed `outputSchema`, and a fixture in contract mode.

## 0.29.0

- Changes in batch (`src/batch.ts`, from the server template): new tools
  `register_payments`, `create_journal_vouchers`, `upsert_products`,
  `upsert_customers` and `create_time_entries` take `items`, 1 to 200 rows of
  `register_payment`, `create_journal_entries`, `upsert_product`,
  `upsert_customer` or `create_time_entry`. Every row is checked before
  anything is sent; the rows then go one at a time, at most 4 at once. The
  answer has one outcome per row: `ok`, `failed` (certainly not written, with
  the reason) or `unknown` (may have been written). Only a batch in which every
  row failed is an error, and its text starts with e-conomic's own error.
- Catalog: `batch: { itemsField, maxItems, rowTool, itemLogFields }` on a batch
  tool, `itemCount` in `resolveEconomicChange`, and the new
  `resolveEconomicBatchChange` with each row's log values.

## 0.28.2

- CI and publish workflows check out the code with `persist-credentials: false`,
  so the GitHub token is not left in the checkout. No change to the server itself.

## 0.28.1

Follow-up to the review of 0.28.0 (#112). No change to the answer's form.

- `key_figures` checks that the periods of a span follow each other without a
  gap or overlap, within an accounting year and across a change of year, not
  only that the first and last dates are period boundaries. A span with a gap
  is refused in one sentence; when the earlier dates have one, there is no
  comparison and `noComparison` is `periodsDoNotMatch`. e-conomic gives whole
  period lists, so this is a defence in depth.
- The description of `toDate` says what happens when only `fromDate` is given:
  the span ends with the latest finished period, or, when `fromDate` lies after
  it, with `fromDate`'s own period.
- Tests: the Danish date in summer time and on the nights the clock changes.

## 0.28.0

`key_figures` compares with the same dates twelve months earlier, from
e-conomic's own accounting years and periods (#110). **Breaking** for
embedders that read its answer: the form changes, and `previousYear` is gone.

- The comparison was wrong in three ways. Without `period`, the year so far
  was compared with the whole year before; with `period`, with the same period
  number in the year before, which is another month when the years do not
  begin in the same month or are not equally long (a first year of 18
  months); and a year of 18 or 6 months was compared with one of 12 without
  saying so. Now "the year before" is the same dates twelve months earlier
  (the last day of a month becomes the last day of the same month: 2028-02-29
  becomes 2027-02-28, 2029-02-28 becomes 2028-02-29), read from whichever
  accounting years and periods hold them. The periods' dates are read from
  e-conomic (`GET /accounting-years/{year}/periods`), never assumed to be
  calendar months.
- New input `fromDate` and `toDate`: the first day and the last day of an
  accounting period. The span may cross a change of accounting year, at most
  24 periods. `accountingYear` and `period` work as before but cannot be given
  with dates; a `period` is turned into its dates, and its comparison follows
  the dates. Without input: from the first day of the accounting year that
  holds the latest finished period to that period's last day (before: the
  whole year that holds today). A year created ahead of time is not used.
- When the comparison cannot be made cleanly, it is not made: `comparison` is
  `null` and `noComparison` gives the reason (`notAskedFor`,
  `beforeFirstAccountingYear`, `longerThanTwelveMonths`,
  `periodsDoNotMatch`). A date that is not a period boundary, dates in the
  wrong order, dates with `accountingYear`, more than 24 periods, dates outside
  every year, or an unknown year or period are refused in one sentence, the
  boundary refusal naming the nearest valid dates.
- The answer: `period` (`fromDate`, `toDate`, `periods`,
  `includesUnfinishedPeriod`), `accountingYears` (each year the span touches
  with its dates, number of periods and `closed`), `currency`, `figures`,
  `comparison` (`period`, `accountingYears`, `figures`, `changePercent`),
  `noComparison`, `firstAccountingYearFromDate`, `balancesNow` and
  `invoicesNow`. `accountingYear`, `period`, `fromDate`, `toDate` and
  `previousYear` at the root are gone. `figures`, `balancesNow` and
  `invoicesNow` are unchanged. `changePercent` has one decimal, and is `null`
  when the earlier figure is zero or negative, and for every figure while a
  period in the span has not ended. A period without entries gives zero with
  its dates (before: no dates).
- `currency` is the ISO 4217 code of the base currency from `/self`, or
  `null` (before: the text `base currency of the agreement`).
- Totals are read per year when a whole year lies in the span, else per
  period, at most four requests at a time. A comparison is only made for a
  span of at most twelve months, so with monthly periods, as e-conomic makes
  them, it is at worst 24 period totals besides the fixed reads (and never
  more than 24 for the span and 24 for the comparison). Nothing is kept
  between calls.
- `upstream` of `key_figures` adds `GET /accounting-years/{number}/periods`
  and `GET /self`; the periods endpoint is in the service catalog. The
  contract fixture has the new form.

## 0.27.0

Answers in a fixed form in the embedded gateway. Additive for embedders.

- `outputSchema` on `check_connection`, `company_context` and `key_figures` in
  `economicGatewayTools` and `economicToolCatalog`: JSON Schema with an object
  root for the `structuredContent` the server composes for them. Amounts are
  numbers in the base currency rounded to two decimals, as before; dates are
  ISO 8601; a value e-conomic did not give is `null`.
- `company_context` keeps its form for every agreement: text fields are
  strings (a number e-conomic gives, such as a zip code, is written as text),
  `agreementNumber` and `moduleNumber` are whole numbers, and
  `internationalLedger` is a boolean; anything else is `null`. Before, a field
  could carry whichever scalar type e-conomic sent.
- The contract fixture of `key_figures` has `currency`, as the live answer does.
- `test/output-schema.test.ts` checks the live and contract answers against the
  forms with Ajv.

## 0.26.0

Changing draft quotes and draft orders in the embedded gateway (#106).
Additive for embedders.

- Write tools `update_draft_quote` and `update_draft_order`: change the date,
  due date, currency, payment terms, recipient name or VAT zone, reference or
  notes of a draft quote or order, or replace all its lines (same line shape
  as `create_draft_quote`). The document keeps its number. Read-merge-write
  with REST `GET`/`PUT /quotes/drafts/{n}` and `/orders/drafts/{n}`: right
  before the `PUT` the draft is read, must answer with its own number, and
  must not be found under `/sent` or `/archived` (as the delete tools check);
  otherwise nothing is changed. Only the schema's writable fields go back (no
  links, amounts or margins); each line keeps its unit's name, which
  e-conomic requires on a line with a unit. The layout is kept as read: it is
  not in e-conomic's `PUT` schema for quotes and orders, and a `PUT` replaces
  the whole document. Notes given are merged into the draft's notes.
- The customer stays the draft's own unless `customerNumber` is given. A new
  customer is read and sets the recipient (name, VAT zone), currency and
  payment terms unless they are given; the old customer's recipient address
  and contact, delivery location, delivery address and customer contact
  reference are removed. The answer names both customers.
- The exchange rate belongs to the currency. When the currency changes
  (given, or from a new customer), `exchangeRate` must be given, or nothing is
  changed: the draft's rate is never carried over to another currency.
  e-conomic documents a daily rate only for a quote or order created without
  one, not for a `PUT`. Without a change of currency the draft keeps its rate
  unless `exchangeRate` is given.
- Risk `write`, off by default. Log values: the quote or order number, the
  customer number when given, the dates and the line count.
- Fence: a `PUT` under `/quotes` or `/orders` is refused except on one draft
  (`/quotes/drafts/{n}`, `/orders/drafts/{n}`), and every `PATCH` there.
- Not offered: changing the layout of a quote or order (not writable in
  e-conomic's schema), sending, or changing a sent or archived document.

## 0.25.1

The answer for a missing add-on module (0.25.0) was given in two cases where
it must not be (#101). Both are fixed; a host that does not count a marked
answer as a failure would otherwise lose the failure.

- Only a refusal (HTTP 403) is asked about, as a positive list. In 0.25.0 the
  agreement was read after any HTTP error but 401, 408 and 429, so an outage
  at e-conomic (500, 502, 503, 504) on an agreement without the module was
  answered as a missing module. Now every other status goes on as e-conomic's
  own error, unmarked, and `/self` is not read: a 5xx, a 404 ("Time entry 5
  does not exist" stays that), a 400, a 409. e-conomic's documentation names
  no status for a missing module; it describes 403 as access denied "even
  though you were authorized", and 403 is the status seen for it.
- A refusal that the app's roles explain is no longer overruled by the module
  answer. The same `/self` answer must show that the app's roles in the grant
  (`application.requiredRoles`) include one that reaches the resource of each
  request e-conomic refused in the call. The roles follow the concrete
  resource, as e-conomic's OpenAPI documents for the projects, subscriptions
  and dimensions APIs name them (`src/economic/app-roles.ts`): `SuperUser` or
  `ProjectEmployee` for projects, time and mileage; `SuperUser` or `Sales`
  for employees, employee groups and subscriptions; all four roles for the
  dimensions themselves, their values and distributions; `SuperUser` or
  `Bookkeeping` for dimensions on draft and booked entries; `SuperUser` or
  `Sales` for dimensions on sales document lines and booked invoice lines.
  `set_entry_dimensions` therefore goes by the role of its `target`. When
  the roles do not reach the refused resource, the refusal is of something
  outside the module, or the answer does not say which roles the app has,
  e-conomic's own error stands.
- The table of roles is held to e-conomic's documents by a test: the roles of
  every operation of the three APIs are in
  `test/fixtures/economic-app-roles.json` (`npm run fixture:app-roles` writes
  it from the documents of the versions the catalog pins).
- A list of modules with an entry that names no module (`null`, `{}`, a
  string, a number that is not an integer) shows nothing about the module:
  e-conomic's own error stands. In 0.25.0 such a list was read as "the module
  is not there".
- The client records the requests e-conomic refused with 403
  (`EconomicClient.refused`: method, API and path, never the query), which is
  what the role check goes by.

## 0.25.0

An agreement without an add-on module gets a plain, marked answer from every
tool that reads or changes the module's data (#99).

- The project tools (`project_overview`, `upsert_project`,
  `create_time_entry`, `update_time_entry`, `create_mileage_entry`,
  `approve_time_entries`, `delete_time_entry`) now answer "The Project module
  is not enabled for this agreement in e-conomic" when e-conomic answers a
  request with an error and the agreement's modules (`GET /self`) do not list
  the module, as the subscription and dimension tools already did. Before,
  they passed on e-conomic's own error (for example HTTP 403), which a host
  could not tell from an access that does not cover the resource.
- The same answer for reads of a module's data through `search_entities` and
  `get_entity` (the projects, dimensions and subscriptions services, and the
  classic REST `departments` and `departmental-distributions`): the module is
  taken from the target that is read, not from the tool.
- New on such an error result: `missingModule: 'project' | 'dimension' |
  'subscription'` (`EconomicModuleId`), so a host can answer in its own words
  and need not count the call as a failure. `failure` still carries the
  status e-conomic answered with. New on a catalog entry: `module`, for the
  tools that belong to one module.
- A module is recognised by its number in `/self` (`moduleNumber` 4, 14 and
  74) as well as by its name, so a name in another language is not taken as a
  missing module.
- The modules are read only when e-conomic answered with an HTTP error: no
  longer after a request that got no answer (a timeout), and now also when the
  tool answers the error in its own words ("Time entry 5 does not exist").
  Not after a 408 or a 429, where another request only adds to the load.
  For employees and employee groups, which e-conomic also gives without the
  Project module, only after a 403 (`upsert_employee` too, which for the same
  reason has no `module` in the catalog). As before, a refused access (401)
  is never turned into a module answer, and e-conomic's own error stands
  when the modules cannot be read.
- `upstream` in the catalog declares the read of `/self` for every tool that
  may make it, now including the project tools, `search_entities` and
  `get_entity`.

## 0.24.1

- Licensor and copyright holder corrected to Borgels Services ApS in `LICENSE`,
  `NOTICE` and `CONTRIBUTING.md`. The license is unchanged (FSL-1.1-ALv2).

## 0.24.0

- License changed from Apache-2.0 to the Functional Source License, Version 1.1,
  ALv2 Future License (FSL-1.1-ALv2). You may read, run, modify and use the code
  internally and contribute changes; offering it as a competing commercial
  product or service is not allowed. Each version becomes Apache-2.0 two years
  after its release. Versions released before 0.24.0 remain under Apache-2.0
  (see `NOTICE`).

## 0.23.0

- Gateway error results carry failure metadata: when e-conomic answered with
  an HTTP error (or a redirect, which is refused), the result has
  `failure: { httpStatus, requestId? }`, so a host can count failures by
  status without reading their text. `requestId` is e-conomic's own id from a
  response header (`REQUEST_ID_HEADERS`), kept only when it is a hex id of 8
  to 64 characters (one run of hex digits, or groups of four or more joined by
  single hyphens, as in a UUID) and does not hold the shape of a personal
  number. It is checked again after redaction, and an id that shares a piece
  with a credential is dropped (`SecretRedactor.sharesPiece`). Never the body
  (nor its `logId`), the vendor's error code or message. The error text is
  unchanged. The shared helpers are in `src/errors.ts` (`vendorRequestId`,
  `requestIdFrom`, `failureMetadata`).
- Covered: every HTTP error of the client, a refused redirect, a missing
  record answered in our own words (404, for example "Draft invoice 5 does
  not exist", also when a delete tool finds no record, and the 404 behind a refused
  create of an upsert), a module that is not
  enabled, and a booking blocked because
  the attached documents could not be read (the HTTP error is kept as the
  cause). When an error body cannot be read (a timeout or a dropped
  connection), the error is now e-conomic's status alone instead of a
  transport error.

## 0.22.1

Fix: the policy `maxAmount` treated identifiers as amounts (#46, by
@carlhye).

- `maxAmount` compared every number in a write's body with the limit, so a
  customer number, account number or invoice number above the limit (an
  ordinary 8-digit customer number, say) blocked every write for that
  customer with "amount exceeds policy maxAmount". Now only numbers reached
  through a monetary key are compared.
- Monetary keys: `amount`, `total`, `price` (as before: `netAmount`,
  `grossAmount`, `vatAmount`, `amountDefaultCurrency`, `totalNetAmount`,
  `unitNetPrice`, `unitCostPrice`, `salesPrice`, `costPrice`,
  `recommendedPrice`, ...) plus `remainder`, `balance` and `creditLimit`.
  Arrays and objects under a monetary key inherit it
  (`{ totals: { net: 60000 } }` is caught), except keys that are plainly not
  money (`...Number`, `id`, `...Id`, `...Code`, `...Percentage`, `quantity`,
  `...Rate`). A numeric string under a monetary key is compared like a
  number. Negative amounts (credit notes) count by their absolute value.
- Tests cover the bodies of draft invoices, quotes, orders, credit notes,
  journal vouchers and payments, products and customers.
- The embedded gateway sets no `maxAmount`, so it is unaffected; booking's
  per-entry check in `bookings.ts` is unchanged.

## 0.22.0

VAT set-up in the embedded gateway (#71). Additive for embedders.

- Read tool `vat_overview`: the VAT codes with their rates and accounts
  (default, `/vat-accounts`), the VAT types (`/vat-types`) and the VAT zones
  (`/vat-zones`). With `rest:vat-types`, `number` and `reportSetups: true`,
  the fields of the VAT return a VAT type reports to
  (`/vat-types/{n}/vat-report-setups`). Read only: e-conomic's API has no way
  to file a VAT return, and none is offered.
- Checked against the demo agreement: every target answers.

## 0.21.0

Changing draft invoices, and credit notes as drafts, in the embedded gateway
(#70). Additive for embedders.

- Write tool `update_draft_invoice`: changes the date, due date, payment
  terms, layout, reference or notes of a draft invoice, or replaces all its
  lines (same line shape as `create_draft_invoice`). Read-merge-write with
  REST `GET`/`PUT /invoices/drafts/{n}`: only the schema's writable fields
  go back (no links, amounts or margins), and notes given are merged into the
  draft's notes. Log values: the draft number, the dates and the line count.
- Write tool `create_credit_note_draft`: a draft invoice that credits a booked
  invoice, with its customer, recipient, currency, terms and layout, and its
  product lines (or the chosen `lineNumbers`) at negative quantities. The
  reference is the credited invoice's number unless one is given. With
  payment terms of the type `dueDate`, the draft gets `dueDate` (given, or the
  credit note's date). It is booked
  like any draft with `book_invoice`. Log values: the invoice number, the date
  and the line count.
- This release adds no deletion (a whole draft can be deleted with
  `delete_draft_invoice` from 0.20.0); deleting single lines and
  `PUT /invoices/drafts/{n}/sensitive-data` are not offered.
- The demo agreement is read-only, so both writes are tested with recorded
  answers in e-conomic's REST shape (read from the demo agreement).

## 0.20.0

Deleting drafts and booking a whole journal in the embedded gateway (#88).
Additive for embedders; the fence is narrower for `DELETE` only.

- Delete tools (write, not booking): `delete_journal_entry` (a draft entry of
  a journal, journalsapi `DELETE /draft-entries/{n}`), `delete_draft_invoice`,
  `delete_draft_quote`, `delete_draft_order` (REST `DELETE /…/drafts/{n}`)
  and `delete_time_entry` (projectsapi `DELETE /TimeEntries/{n}`). Each reads
  the record's status right before the `DELETE`: it must be found as a draft
  (a quote or order also not sent or archived; a time entry with `isApproved`
  and `isReconciled` both false). A 404, any other error, or an answer
  without a body deletes nothing. Change action `delete`; log values are
  numbers only.
- `book_journal` (booking): books every draft entry of one journal, up to
  100. The caller gives `entryCount`; when the journal holds another number,
  nothing is booked. Exactly the entries read and checked are booked through
  `bookdraftentries`, with the guardrails of `book_journal_entries` (vouchers
  need a document unless `requireVoucher: false`). Log values: `journalNumber`
  and `entryCount`.
- The fence (`GATEWAY_FENCE`) refuses `DELETE` on every path but the five in
  the new export `GATEWAY_DELETABLE`. Still fenced: `deletebulk` and
  `/draft-entries/delete/{n}`, booked invoices and entries, customers,
  suppliers, products, accounts, projects, attached documents, the
  whole-journal booking paths (`/book`, `bookWithDateInterval`), bank
  information, accounting years, the chart of accounts, users and settings.

## 0.17.0

Dimensions in the embedded gateway (#69). Additive for embedders.

- Read tool `dimension_overview`: dimensions (default), values and
  distributions, and the dimension values set on draft entries, sales
  document lines, booked entries and booked invoice lines (dimensionsapi
  v5.3.1). Needs the dimension module; the tool says so plainly when it is
  off.
- Write tool `set_entry_dimensions`: sets the value of a dimension on a draft
  journal entry (`journalNumber`, `entryNumber`) or a draft sales document
  line (`documentNumber`, `lineNumber`). It reads what is set for that
  dimension and adds it (POST) or changes it (PUT with its `objectVersion`).
  Log values: numbers only.
- Not offered: creating, changing or deleting dimensions, values or
  distributions (set-up, like the chart of accounts), dimension values on
  booked entries, and every DELETE.
- Checked against the demo agreement (dimension module on): all reads answer.
  The writes are tested with recorded answers after the API's schema, as the
  demo agreement is read-only.
- A tool that needs a module asks `/self` only when a request fails with
  something other than a refused access: a 401 always goes on as
  e-conomic's own error (from 0.16.0).

## 0.16.0

Subscriptions in the embedded gateway (#68). Additive for embedders.

- Read tool `subscription_overview`: subscriptions (default), subscribers and
  subscription lines (subscriptionsapi v6.0.3). The catalog names the lines
  `subscriptionlines`, as the API pages them; `SubscriptionLines` answered 404.
- Write tool `add_subscriber`: adds a customer to a subscription with a start
  date and the end of the first period, and optionally an expiry date, a
  quantity factor or a discount. Log values: numbers and dates.
- Write tool `end_subscriber`: sets the last day a subscriber can be invoiced
  (`expiryDate`) by read-merge-write; read-only fields are not sent back.
  Nothing is deleted.
- A tool that needs a module (`module` in the tool table; here the
  subscription module) reads the agreement's modules in `/self` when a
  request fails, and answers plainly when the module is not enabled. That
  read of `/self` is in the tool's `upstream`.
- Checked against the demo agreement: all three reads answer. The demo
  agreement is read-only, so the writes are tested with recorded answers
  after the API's schema.

## 0.15.0

Projects and time in the embedded gateway (#67), and a fix of the project
and time-entry bodies.

- Fix: `upsert_project` and `create_time_entry` sent bodies in the classic
  REST shape (`projectGroup: { projectGroupNumber }`, `project: {...}`,
  `hours`, `description`), but projectsapi's `Project` and `TimeEntry` are
  flat: `projectGroupNumber`, `customerNumber`, `responsibleEmployeeNumber`,
  `isBarred`, `number`; and `projectNumber`, `activityNumber`,
  `employeeNumber`, `numberOfHours`, `text`. Both now send that shape. A new
  project needs only `name` and `projectGroupNumber`, as the API says. The
  tools' input is unchanged.
- Write tool `update_time_entry`: changes the date, hours, activity, project
  or note of a time entry that is not approved (read-merge-write with its
  `objectVersion`; read-only fields are not sent back). An approved entry is
  refused.
- Write tool `create_mileage_entry`: a trip in kilometres on a project for an
  employee. `from` and `to` are free text and never logged.
- Booking tool `approve_time_entries` (`booking: true`): approves time
  entries, which books their cost on the project. e-conomic has no way to
  undo an approval through its API, so it runs only when the host policy sets
  `allowBooking`, as the other booking tools.
- `project_overview` also reads mileage, mileage and time prices, a
  project's activities, and what an employee may register on
  (`Projects/allowed`, `Activities/allowed`, with the query the API needs).
- No deletion of projects, time or mileage; `upsert_employee` is unchanged.
- Checked against the demo agreement (SuperUser, with the projects module):
  every project read answers. The demo agreement is read-only ("The license
  is read-only"), so the writes are checked against projectsapi v1.1.1's
  schemas and with recorded answers in the tests.

## 0.14.2

Fix: a 401 on the voucher lookup of a booking goes on as e-conomic's own
error (#82), not wrapped in `Booking blocked…`. Test: every tool passes a 401
on first in its error also when it comes on a later request, and a missing
customer of a draft invoice keeps its own message.

## 0.14.1

Fix: a refused access is never hidden behind a tool's own message (#73,
borgels/letmcp#550).

- `create_draft_invoice` answered every failure of its customer lookup with
  `Customer … could not be read from e-conomic.`, also an HTTP 401 when the
  agreement grant had been withdrawn. Only a 404 gets that message now; any
  other error goes on as e-conomic's own HTTP error, as in every other tool,
  so an embedding host can tell that the access was taken back.
- Test: every tool that sends a request answers an HTTP 401 with
  `e-conomic API request failed with HTTP 401`.

## 0.14.0

Key figures in the embedded gateway (#66). Additive for embedders.

- Read tool `key_figures`: for an accounting year (default: the year that
  holds today) or one of its periods, with the same figures for the year
  before (`compare`, default true): turnover, gross profit, contribution
  margin, result before depreciation, operating result, result before tax and
  result. They are summed per key figure code (accountsapi `KeyFigureCodes`
  and each account's `keyFigureCodeNumber`) from the totals per account
  (`/accounting-years/{year}/totals`, or `/periods/{period}/totals`), so they
  do not depend on a company's account numbers. Also, from the current
  balances: cash, receivables, supplier debt and VAT owed (the VAT accounts in
  `/vat-accounts`); and from `/invoices/totals`: unpaid and overdue invoices.
  The answer has sums only: no account, entry, customer or supplier. Income
  is shown positive.
- `report_data`: with `rest:accounting-years`, `number` (the year) and
  `totals: true`, the totals per account for the year, or for one `period`.
- The catalog has `/accounting-years/{number}/totals`,
  `/accounting-years/{number}/periods/{period}/totals` and `/invoices/totals`.
- Checked against the demo agreement: `key_figures` for 2022 and the totals
  of a period answer.

## 0.13.0

Attached documents (bilag) and PDFs in the embedded gateway (#65). Additive
for embedders, and a fix of the booking guard.

- Write tool `attach_voucher_file`: attaches a PDF, JPEG or PNG to a voucher
  of draft or booked entries by voucher number and accounting year, with
  documentsapi `POST /AttachedDocuments` (multipart). The file must be strict
  base64, at most 9 MB (e-conomic's limit), and its first bytes must match the
  given type. When the voucher already has a document the call fails, unless
  `onConflict` is `merge`. The log values are the voucher number, the year and
  the type; never the file or a file name.
- Read tool `get_document`: attached documents (default) or draft and booked
  invoices; with `number` and `pdf: true` it returns the record's PDF as
  `{ contentType, sizeBytes, base64 }`, at most 4 MB (larger is refused with a
  clear message). The HTTP client reads such an answer as bytes and stops at
  the limit.
- Fix: the booking guard (`book_journal_entries`, and the standalone
  server's booking) looked a voucher's document up at
  `/AttachedDocuments/{voucherNumber}`, but that path takes the document's own
  number. It now lists the voucher's documents with a filter on voucher number
  and accounting year (the year of the voucher's entries, from
  `/accounting-years`), so a voucher with a document can be booked and one
  without cannot.
- No deletion of attached documents (`DELETE /AttachedDocuments`, `deletebulk`)
  in `./gateway`; a test checks that no tool's upstream has one.
- `npm run check:demo` also fetches the PDF of an attached document and of a
  booked invoice from the demo agreement.

## 0.12.0

Quotes and orders in the embedded gateway (#64). Additive for embedders.

- Read tools `quote_overview` and `order_overview`: draft (default), sent or
  archived quotes and orders on the classic REST surface, or one document with
  its lines. Each reads only its own three collections.
- Write tools `create_draft_quote` and `create_draft_order`: a draft built
  exactly like `create_draft_invoice` (customer defaults, first layout, lines
  with a product each), posted to `/quotes/drafts` or `/orders/drafts`.
- Write tools `upgrade_quote` (`to`: `order` or `draftInvoice`) and
  `upgrade_order` (to a draft invoice): read e-conomic's upgrade template for
  the draft and post it, as e-conomic documents. The policy is checked before
  the template is read. Nothing is booked or sent.
- Log values (`change`): customer number, currency and date for the drafts,
  plus the line count; the quote or order number and the target for the
  upgrades. No names or free text.
- Not offered: sending a quote or order (`/quotes/sent`, `/orders/sent`) and
  deleting drafts. A test checks that the only quote and order write endpoints
  are the two draft POSTs.
- A read answer with more pages says "1 of 3 records", not "1 of 3 record".
- `npm run check:demo` prints only the summary line or the HTTP status, never
  an error body.

## 0.11.0

Embedded gateway: a fixed fence for a broad app role (SuperUser), #73.

- **Fence.** `GATEWAY_FENCE` (src/economic/fence.ts, exported from
  `./gateway`) lists requests the gateway never sends, whatever the host
  policy: every `DELETE` and `delete`/`deletebulk` path, writes to `/self`
  (company record, bank information, user, settings), any write with `bank`
  in the path, users, app roles, agreements and settings, webhooks, booking a
  whole journal (`/book`, `bookWithDateInterval`), accounting years and the
  chart of accounts. It is checked in the HTTP client right before `fetch`,
  on the path decoded and lower-cased. The standalone server does not use it.
- **Breaking:** `upsert_account` is always refused by the gateway (the chart
  of accounts is behind the fence), before any request and in contract mode
  too: a write tool whose every write is fenced is refused up front. Hosts
  that already disabled it see no change.
- **Breaking:** `additionalFields` is removed from `upsert_project`,
  `create_time_entry`, `upsert_supplier`, `upsert_employee` and
  `upsert_account`. Write tools accept only the fields in their schema;
  nothing is passed through. `upsert_supplier` gains `phone`. Bank fields are
  still refused first, with the bank message.
- The credential headers (`X-AppSecretToken`, `X-AgreementGrantToken`) are
  set after any headers given with a request, and a request that tries to
  give either (in any letter case) is refused before it is sent.
- Every gateway result, early refusals included, passes through the call's
  redactor (the call's token is registered before any check), so a token
  e-conomic echoes in an answer, or one given in the input, never reaches the
  caller. Structured content is redacted as data and the text block's JSON is
  written again from it, so it stays valid JSON equal to the structured
  content.
- Tests: each fenced path is refused before sending, every declared upstream
  request passes the fence and is a catalog endpoint, no tool takes a method,
  path or URL, every write schema is closed, and both tokens are redacted
  from errors and answers that repeat them.
## 0.10.3

The catalog uses the OpenAPI versions e-conomic publishes (apis.e-conomic.com,
read 20.11.2026), and two read targets that answered 404 are fixed (#72).

- journalsapi v15.0.0 -> v16.0.1, q2capi v5.1.0 -> v7.0.0, bookedEntriesapi
  v4.0.0 -> v7.0.0, documentsapi v3.0.1 -> v4.0.2, accountsapi v7.0.0 ->
  v7.0.1, dimensionsapi v5.3.0 -> v5.3.1, productsapi v2.0.0 -> v2.1.0,
  projectsapi v1.1.0 -> v1.1.1. The changelogs of these versions only add
  fields, error codes and endpoints, or correct documentation; no endpoint the
  server uses was removed or renamed. The old versions still answer and send no
  deprecation or sunset header.
- `accounting_entries` reads `booked-entries/matched-pairs` at
  `/booked-entries/matched-pairs`: the API has no `/paged` endpoint for it.
  The catalog marks such resources as `unpaged`.
- `product_overview` no longer offers `products:specialprices`. Special prices
  are not a top-level resource in productsapi; `/specialprices/paged` answered
  404 (#63).
- `npm run check:demo` calls every read tool of `./gateway` on every target it
  may read against e-conomic's public demo agreement (tokens `demo`), and
  prints one line per call, never the data. All targets answer with v0.10.3.

## 0.10.2

Fix: `product_overview` read products at a path that does not exist.

- Products in the OpenAPI products service (`productsapi/v2.0.0`) are paged
  at `/productspaged/paged`, as e-conomic's documentation for the products
  API lists. `/products/paged` answers 404 for every agreement, so
  `product_overview` failed on its default target (#61).
- The catalog now records a service's own page path where it differs from
  `/{resource}/paged` (`pagedPaths`), and the read resolution, the endpoint
  allowlist and the `upstream` list in `economicToolCatalog` all use it.
  `GET /products` and `GET /products/{number}` are unchanged.
- Checked with GET requests against e-conomic's demo agreement: products,
  product groups, price groups and sales prices in currencies all answer.

## 0.10.1

Embedded gateway: the data is now in the text block too. Fix for embedders
whose AI client reads only the text.

- Every successful `callTool` result has its `structuredContent` serialized
  as compact JSON in the text block, after the summary line and a blank
  line: `summary\n\n{...}`. Before, the text held only the summary, so a
  client that reads the text (as Claude does) got no data, for example only
  `company_context: company, agreement, modules and settings.`. The MCP
  specification says a tool that returns structured content should also
  return the serialized JSON in a text block.
- The JSON is exactly `structuredContent`, so the existing removal of bank
  details, user data and application tokens applies to the text as well.
- `structuredContent` and error results are unchanged. The result still has
  one text block. Code that compared the whole text with the summary should
  compare the first line (`text.split('\n\n')[0]`).
- The standalone server already returned the data as JSON text; unchanged.

## 0.10.0

Embedded gateway: booking, payments and journal entries, a host policy, and a
bank-detail guard. Additive for embedders.

- New write tools in `economicToolCatalog`: `create_journal_entries`
  (ledger lines and supplier invoices as one draft voucher in a journal),
  `register_payment` (a customer or supplier payment as a draft journal
  line), and the booking tools `book_journal_entries` (explicit draft
  entries, by entry or voucher numbers, with the standalone server's booking
  guardrails), `book_invoice` (`POST /invoices/booked` with
  `sendBy: none`) and `match_open_items`. One call is one change; the host
  logs before it calls, so there is no prepare/commit step in the embedding.
- Host policy: `createEconomicGateway({ policy: { enableWrites, allowBooking,
  disabledTools, allowedTools } })`. Booking is off unless `allowBooking`
  is set (and needs writes). Disabled or not-allowed tools are left out of
  `gateway.tools` and refused by `callTool`, also in contract mode.
  Unknown tool names and contradictions throw at creation.
  `gateway.policy` is the resolved policy.
- Catalog entries gain `booking` and, for write tools,
  `change: { action, record, logFields }`, where each log field has one
  type (record number, number list, amount, quantity, date, currency,
  accounting year, enum). New `resolveEconomicChange(tool, input)` returns
  only values of the right type, so names and free text never reach a log.
- Contract mode refuses write tools while writes are off, as live mode does
  (it used to answer with a fixture). Contract-mode hosts that write pass
  `enableWrites`.
- Raw endpoint calls in the standalone server are canonicalised against the
  catalog before any policy or bank check (a template without the leading
  `/` named the same endpoint but slipped past slash-led patterns), and
  `checkPolicy` adds a missing leading `/` itself.
- Bank details are never changed: bank fields (`bankAccount`,
  `remittanceAdvice`, `paymentDetails`, `bankInformation`, IBAN,
  SWIFT/BIC, giro, registration number) are refused in gateway write input and
  bodies, and a supplier update is refused if its bank details would change.
  The standalone server's `economic_call_endpoint` and
  `economic_commit_prepared_operation` apply the same guard. The built-in
  write policy denies writes to `/self`.
- Booking reads the journal's draft entries to the end (at most
  `MAX_DRAFT_PAGES`, 200 pages) and refuses to book when the list does not
  end within the cap, in the gateway and the standalone server alike; it used
  to stop silently after ten pages and could book part of a voucher.
- Currency is an ISO 4217 code written in capitals (`DKK`), in the tool
  input and in the log values; lower case and three-letter words that are not
  codes are refused.
- `validateBooking` takes the amount limit as an argument when called from
  the gateway, so the gateway never reads `ECONOMIC_POLICY_PATH`.
- Catalog: `POST /journals/{journalNumber}/vouchers` (REST, draft) and
  `POST /invoices/booked` (REST, dangerous).

## 0.9.0

Embedded gateway (`mcp-server-e-conomic/gateway`): fixed read targets per tool,
catalog export, and per-call credentials. Breaking for embedders; the
standalone stdio/HTTP server is unchanged.

- Each narrow read tool reads only a fixed list of `{ serviceId, resource }`
  targets that matches its name and description, enforced before any request
  is sent (also in contract mode). `serviceId` and `resource` are enums in the
  input schema; unknown input fields are refused. `get_entity` is the one broad
  tool (any read endpoint in the catalog) and says so in its title and
  description. `report_data` no longer reads booked entries (use
  `accounting_entries`), and `search_entities` lists master data only.
- New exports, in the server family's shape: `economicToolCatalog` (frozen
  `GatewayToolCatalogEntry[]`; per tool `upstream` with every request it may
  make, plus the e-conomic additions `broad` and `defaultRead`), the
  `EconomicGateway` type, `economicServiceCatalog` (frozen; services,
  resources, endpoints with read/write marking) and
  `resolveEconomicReadTarget(tool, input)`. A test checks that every request a
  tool makes is declared in its `upstream`.
- `EconomicClient` takes `credentialEnv` (where omitted credentials, base URLs
  and timeout are read from; default `process.env`); the gateway passes `{}`.
- `callTool(name, input, context?)` with
  `{ caller?, requestId?, credentials?: { agreementGrantToken } }`.
- The embedded gateway never reads `ECONOMIC_*` environment variables.
  `appSecretToken` is required at creation outside contract mode; the
  agreement grant token comes from the call context or the options. Writes
  are enabled only by `enableWrites`. A blank or whitespace-only token counts
  as missing.
- With writes off, write tools are refused before any request (they used to
  send their preparatory reads first).
- Token redaction uses a `SecretRedactor` per gateway instance (and per call),
  instead of the module-global set; the standalone server keeps a process-wide
  redactor for its environment tokens.
- The `search_entities` and `supplier_overview` defaults read `/customers` and
  `/suppliers` (they built a REST `/paged` path the allowlist refused).
- Results carry a short summary text next to `structuredContent`.
- `company_context` returns only company name, address, CVR/VAT number,
  agreement number and type, modules and settings, not bank details, user
  data or the app's tokens. `check_connection` returns `{ connected: true }`
  (also in contract mode).

### Upgrade notes (embedders)

- Pass `appSecretToken` to `createEconomicGateway`; pass the agreement grant
  token per call in `context.credentials` (or once in the options for a
  single-tenant host). `ECONOMIC_APP_SECRET_TOKEN`,
  `ECONOMIC_AGREEMENT_GRANT_TOKEN`, `ECONOMIC_BASE_URL_*`,
  `ECONOMIC_TIMEOUT_MS`, `ECONOMIC_ENABLE_WRITES` and `ECONOMIC_POLICY_PATH`
  no longer affect the gateway.
- `callTool` no longer throws on upstream or validation errors; it returns an
  `isError` result with a redacted message.
- Inputs that named a `serviceId`/`resource` outside a tool's list, or a
  `selfUrl` on a tool other than `get_entity`, are now refused.

## 0.8.0

HTTP transport, upstream client and supply chain.

- HTTP transport fails closed: it refuses to start on a non-loopback bind, or
  with `MCP_ALLOW_ANY_ORIGIN=true`, unless `MCP_HTTP_TOKEN` is set.
  `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` is an explicit escape hatch.
- `MCP_HTTP_TOKEN` must be at least 32 printable ASCII characters without
  whitespace.
- Failed authentication is limited per client address (429 with
  `Retry-After`; `MCP_AUTH_FAILURE_LIMIT`, `MCP_AUTH_FAILURE_WINDOW_MS`).
  Requests with a valid token are never throttled.
- `Host` header check on loopback binds (`MCP_ALLOWED_HOSTS` to override).
- 401 responses carry `WWW-Authenticate: Bearer`; invalid JSON gets 400
  instead of 500; oversized bodies get 413 before they are read.
- `GET /healthz` (unauthenticated) and graceful shutdown on SIGTERM/SIGINT.
- `PORT`, `MCP_MAX_BODY_BYTES` and boolean flags are validated at startup.
- CI runs on pull requests and before every image publish; images are only
  published from `main` and `v*` tags, with SBOM and provenance attestations.
  GitHub Actions are pinned to commit SHAs.
- Dependency updates; `npm audit --omit=dev` is clean.
- Upstream requests no longer follow redirects, so the `X-AppSecretToken` and
  `X-AgreementGrantToken` headers are never resent to a redirect target; a
  redirect is reported as an error. Upstream error bodies are read up to
  64 KB, and the configured token values are redacted from error messages by
  value (the most recent 100 values are kept). Error messages returned to
  clients are capped at 500 characters after redaction; the full payload
  stays on `EconomicHttpError.payload`.
- `ECONOMIC_TIMEOUT_MS` is validated (1-600000) instead of becoming `NaN`.
- The server reports the package version.
- Contract-mode fixtures and gateway docs use neutral names.

### Upgrade notes

- A deployment that binds a non-loopback address (for example `0.0.0.0` in a
  container) now needs `MCP_HTTP_TOKEN` of at least 32 characters, or the
  server exits at startup. A 64-character hex token (`openssl rand -hex 32`)
  works unchanged.
- Shorter tokens, tokens with whitespace or a trailing newline, and
  non-numeric or out-of-range numeric settings are rejected at startup.
- New optional variables: `MCP_HTTP_ALLOW_UNAUTHENTICATED`,
  `MCP_ALLOWED_HOSTS`, `MCP_AUTH_FAILURE_LIMIT`, `MCP_AUTH_FAILURE_WINDOW_MS`.
- `ECONOMIC_TIMEOUT_MS` must be an integer between 1 and 600000.

Also in this release:


Security hardening:

- Prepared operations are now signed with HMAC-SHA256 using a server secret
  (`ECONOMIC_PREPARE_SECRET`, or a random per-process secret when unset) and
  expire after 15 minutes. Operations prepared by earlier versions must be
  prepared again.
- Booking / open-item match commits re-run all booking guardrails (entries,
  `maxAmount`, vouchers) and require a digits-only `journalNumber`.
- Each write capability is bound to a fixed set of endpoints, enforced at
  prepare and commit; prepare tools no longer accept arbitrary endpoints.
- `selfUrl` must be `https:` on the default port and is resolved to an
  allowlisted read endpoint before it is called.
- Caller-supplied URL path parameters reject empty/dot segments, separators,
  `?`, `#`, and encoded dots/slashes.
- HTTP transport: constant-time Bearer token comparison; refuses to start when
  a `*_TRUST_FORWARDED_USER=true` setting is present without `MCP_HTTP_TOKEN`.
- Linear-time trailing-slash trimming for configured base URLs.

## 0.7.0 (2026-07-15)

Conditional booking (booking duty) — booking stays denied by default:

- `economic_prepare_booking`: validate and prepare booking of EXPLICIT journal
  draft entries via journalsapi v15 `bookdraftentries`. Guardrails: entries
  must exist in the journal, per-entry amounts run the policy maxAmount
  check, and every referenced voucher must have an attached document.
- `economic_prepare_open_item_match`: prepare udligning of booked
  customer/supplier open items (no API undo exists).
- `economic_commit_booking`: the only executor for the two capabilities above;
  the ordinary commit tool rejects them (lets a gateway enforce a separate
  booking duty per tool name). Requires `ECONOMIC_ENABLE_BOOKING=true`.
- Journals service bumped to v15.0.0.

## 0.6.0 (2026-07-15)

- New `economic_prepare_supplier_change` tool (supplier master records via
  classic REST `/suppliers`).
- Default policy now denies `POST /invoices/booked` (classic REST invoice
  booking) — booking was already denied for journals; invoices are now
  consistently draft-only unless a custom policy explicitly allows booking.

## 0.5.1 (2026-07-14)

- `economic_get_company_context` (and the gateway `company_context` tool) now
  calls `GET /self` and returns the agreement's own context — company name,
  CVR, agreement number, modules, settings — instead of the anonymous REST
  root document. Use it to confirm which agreement the server is connected to.

## Unreleased

## 0.5.0

- Added `upsert_account` (risk `destructive`, disabled by default): create a
  general-ledger account via `POST /accounts`, or update by `accountNumber` via
  read-merge-write `PUT /accounts/{number}`. Editing the chart of accounts is a
  structural change, so a hosting control plane should gate it behind approval.
  Policy-gated; covered by live-path, negative-path, and contract-mode tests.

## 0.4.0

- Added supplier and project-employee write tools (risk `write`, disabled by
  default): `upsert_supplier` (classic REST: create `POST /suppliers`, update by
  `supplierNumber` via read-merge-write `PUT /suppliers/{number}`) and
  `upsert_employee` (Projects add-on collection upsert like `upsert_project`).
  Both policy-gated; covered by live-path, negative-path, and contract-mode tests.
- Allowlisted the classic REST supplier write endpoints (`POST /suppliers`,
  `PUT /suppliers/{number}`).

## 0.3.0

- Added gateway read tools for the newer OpenAPI services: `project_overview`
  (Projects add-on: Projects/ProjectGroups/CostTypes/Activities/Employees/
  TimeEntries via the `resource` param, default Projects) and `accounting_entries`
  (booked entries by default; journal draft entries via serviceId/resource). Both
  default OpenAPI-first (`apis.e-conomic.com`) and are enabled by default.
- Added project write tools (risk `write`, disabled by default): `upsert_project`
  (create via `POST /Projects`, update by `projectNumber` via read-merge-write
  collection `PUT /Projects` preserving `objectVersion`) and `create_time_entry`
  (register hours via `POST /TimeEntries`; create only). Both are policy-gated and
  covered by live-path, negative-path, and contract-mode tests.
- Generalized the gateway write-policy check to carry the OpenAPI `serviceId` so
  project writes are governed on the correct surface.

## 0.2.0

- Added an `enableWrites` gateway option: a
  hosting control plane that applies its own write governance opts in
  programmatically instead of via the standalone `ECONOMIC_ENABLE_WRITES` env
  flag. The rest of the write policy (denied paths, max amount) still applies.
- BREAKING: the `create_draft_invoice` gateway tool now enforces the write
  policy. Embedders must pass `enableWrites: true` (or set
  `ECONOMIC_ENABLE_WRITES=true`) for it to execute; previously it ran ungated.
- Added `upsert_customer` and `upsert_product` gateway tools (risk `write`,
  disabled by default). Customers create via `POST /customers` and update by
  `customerNumber` via read-merge-write `PUT /customers/{number}`; products use
  the `productNumber` key to decide create vs update. Both are policy-gated and
  covered by live-path, negative-path, and contract-mode tests.
- Allowlisted the REST customer/product write endpoints (`POST /customers`,
  `PUT /customers/{number}`, `POST /products`, `PUT /products/{number}`).

## 0.1.4

- Added Projects (Projektregnskab) add-on tools: `economic_prepare_project_change`,
  `economic_prepare_project_group_change`, `economic_prepare_employee_change`, and
  `economic_prepare_time_entry`. These model the e-conomic upsert pattern — create
  via `POST /X`, update via `PUT /X` (the full object including its number and
  `objectVersion`; a full replace), delete via `DELETE /X/{number}`. Item-level
  `PUT /X/{number}` and `PATCH` are unsupported by the API (HTTP 405).
- Allowlisted collection-level `PUT /{resource}` for OpenAPI services to reflect
  e-conomic's create-or-update-via-collection behavior, alongside the existing
  item-level operations.
- Added read coverage for project master data managed in the e-conomic UI:
  `CostTypes`, `ProjectStatuses`, `ActivityGroups` (plus `TimeEntries` and
  `Activities`) on the `projects` service.
- Added `economic_attach_sales_invoice_file` to upload a PDF/file attachment to a
  draft sales invoice via multipart `POST /invoices/drafts/{n}/attachment/file`.
- Added `POST /accounts` and `PUT /accounts/{number}` plus extra REST read
  resources (currencies, departments, employees, layouts, payment-terms, units,
  departmental-distributions); fixed the REST single-item GET path to `/{number}`.
- Added a `create_draft_invoice` gateway tool (risk `write`, disabled by default)
  that creates a draft (unbooked, unsent) sales invoice via
  `POST /invoices/drafts`. Currency, payment terms, VAT zone, recipient name, and
  layout default from the customer when not supplied; each line requires a product
  reference (an e-conomic validation requirement). Supports an idempotency key.
  Draft creation does not book or send anything. Covered by contract-mode and
  live-path gateway tests and exercised against a live demo agreement.

## 0.1.3

- Added `economic_attach_voucher_file` tool that uploads a binary attachment
  (typically a PDF) to an existing voucher in a daybook journal via
  `PUT /journals/{n}/vouchers/{ay}-{vn}/attachment/file`. Runs through the
  same policy and audit pipeline as other mutating tools and requires an
  idempotency key.
- Extended `EconomicClient` with `restRawBody()` and a `rawBody`/`rawContentType`
  pair on `request()` so non-JSON request bodies are first-class. `request()`
  now refuses to send a payload that sets both `body` and `rawBody`.

## 0.1.2

- Added Apache-2.0 `LICENSE` file and package metadata.
- Added `SECURITY.md` with the project security contact.
- Added GitHub Actions CI and Dependabot configuration.
- Hardened the Streamable HTTP transport with loopback default binding,
  optional bearer token, configurable CORS allowlist, 10 MiB default
  request-body cap, and explicit override for controlled deployments.
- Added package publish allowlist and `prepack` build guard.
- Refused non-HTTPS e-conomic base URLs except loopback mocks.
- Added transitive dependency overrides for MCP HTTP transport security alerts.
- Updated `zod`, `vitest`, and `@types/node` to current compatible releases.

## 0.1.1

- Added `npm run auth:grant` to capture an e-conomic Agreement Grant Token from
  the documented installation redirect flow.
- Documented the App Secret Token, App Public Token, and Agreement Grant Token
  setup path for users onboarding a real e-conomic agreement.
- Added `ECONOMIC_APP_PUBLIC_TOKEN` and `ECONOMIC_INSTALLATION_URL` examples for
  credential onboarding.

## 0.1.0

- Initial private e-conomic MCP server.
- Added read-first e-conomic client for REST and OpenAPI endpoints.
- Added capability discovery, schema summaries, and allowlisted endpoint calls.
- Added prepared-operation write flow with policy checks, idempotency, and audit logging.
