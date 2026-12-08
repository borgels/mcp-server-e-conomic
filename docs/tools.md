# Tools

## Scope

The server exposes e-conomic through three layers:

- Curated MCP tools for common accounting workflows.
- Discovery tools so MCP clients can find supported resources and endpoint shapes.
- A validated endpoint caller for long-tail coverage, allowlisted against the
  known e-conomic API catalog.

Default install mode is read-only. Writes require explicit environment opt-in,
policy approval, a prepared operation hash, a reason, and an idempotency key.

## Start Here

Ask the MCP client to call:

- `economic_search_capabilities` to find tools, schemas, and endpoint operations.
- `economic_get_capability` to inspect one capability before calling it.
- `economic_get_schema` to inspect known resources for an API area.
- `economic_check_connection` to verify credentials.

## Main Tools

Discovery:

- `economic_search_capabilities`
- `economic_get_capability`
- `economic_get_schema`

Read tools:

- `economic_check_connection`
- `economic_get_company_context`
- `economic_search_entities`
- `economic_get_entity`
- `economic_get_customer_overview`
- `economic_get_supplier_overview`
- `economic_get_product_overview`
- `economic_get_sales_document`
- `economic_get_accounting_entries`
- `economic_get_project_overview`
- `economic_get_document`
- `economic_get_report`
- `economic_reconcile_open_items`
- `economic_validate_payload`

Write preparation and commit:

- `economic_prepare_customer_change`
- `economic_prepare_product_change`
- `economic_prepare_product_group_change`
- `economic_prepare_sales_document`
- `economic_prepare_journal_entry`
- `economic_prepare_payment_registration`
- `economic_prepare_project_change`
- `economic_prepare_project_group_change`
- `economic_prepare_employee_change`
- `economic_prepare_time_entry`
- `economic_commit_prepared_operation`
- `economic_attach_voucher_file`
- `economic_attach_sales_invoice_file`

The project tools target the e-conomic Projects (Projektregnskab) add-on. Projects
collect per-job revenue and cost, project groups route project registrations to
accounts, and an employee can be the responsible person on a project (a new
project needs only a name and a project group).
`economic_prepare_time_entry` registers hours against a project/activity/employee.
The Projects add-on upserts via the collection: create with `POST /X`, update with
`PUT /X` (the full object including its number and `objectVersion`), delete with
`DELETE /X/{number}`. Item-level `PUT /X/{number}` and `PATCH` return HTTP 405, and
a `PUT` is a full replace (omitted fields are cleared). Project status, cost types
and activities are read-only via the API and managed in the e-conomic UI. A time
entry can be changed until it is approved: in the embedded gateway with
`update_time_entry`, and `approve_time_entries` approves entries (a booking tool:
it books their cost and cannot be undone through the API). `delete_time_entry`
deletes a time entry that is neither approved nor reconciled (invoiced).

Long-tail coverage:

- `economic_call_endpoint`

`economic_call_endpoint` is not arbitrary HTTP. It only calls allowlisted
e-conomic API operations and is read-only unless write policy permits the call.

## Write Policy

Writes are blocked unless explicitly enabled:

```sh
export ECONOMIC_ENABLE_WRITES=true
export ECONOMIC_POLICY_PATH="/absolute/path/to/economic-policy.json"
export ECONOMIC_AUDIT_LOG="/absolute/path/to/economic-audit.jsonl"
```

Example policy:

```json
{
  "writesEnabled": true,
  "allowedCapabilities": [
    "economic_prepare_customer_change",
    "economic_prepare_product_change"
  ],
  "allowedServices": ["customers", "products"],
  "allowedMethods": ["POST", "PUT"],
  "deniedPathPatterns": [
    "/journals/.*/book",
    "/entries/draft/.*/book",
    "/booked-entries/match",
    "/webhooks",
    "/vat",
    "/payment"
  ],
  "maxAmount": 10000
}
```

Write flow:

1. Call a `economic_prepare_*` tool with a business reason.
2. Inspect the returned dry-run payload and `operationHash`.
3. Call `economic_commit_prepared_operation` with the full prepared operation,
   matching `confirmOperationHash`, and an `idempotencyKey`.

Prepared operations are signed by the server (HMAC-SHA256) and expire after 15
minutes. Commit only accepts operations this server signed; it re-evaluates the
write policy against the current configuration and ignores the
`policyDecision` returned by prepare. Booking and open-item match commits also
re-run every booking guardrail (entries, `maxAmount`, vouchers) right before
executing.

```sh
# Optional: shared signing secret (use a long random value). Without it, a
# random per-process secret is used and prepared operations do not survive a
# restart or work across replicas.
export ECONOMIC_PREPARE_SECRET="..."
```

Each `economic_prepare_*` capability can only target its own fixed set of
endpoints (for example, `economic_prepare_customer_change` can only write
customer resources), and commit checks the same mapping, so
`allowedCapabilities` in the policy restricts which resources can be written.
