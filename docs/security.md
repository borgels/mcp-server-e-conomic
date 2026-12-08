# Security

## Security Model

- The server acts with one shared e-conomic identity: the credentials in its
  environment. Everyone who can call it acts with the same rights.
- `MCP_HTTP_TOKEN` decides who may call the server at all. It does not tell
  users apart. Per-user authorization belongs in an identity-aware gateway in
  front of the server.
- Tool access is not data access. Disabling or hiding tools limits what a
  client can call, but the upstream credentials decide what data the server can
  reach. Scope those credentials as narrowly as the use case allows.
- The HTTP server does not terminate TLS. Run it behind a reverse proxy that
  does, or keep it on a private network.

## Security And Audit

If `ECONOMIC_AUDIT_LOG` is set, every mutating attempt writes a JSONL record with
timestamp, request id, tool, service, method/path, operation hash, policy
decision, idempotency-key hash, status, and redacted errors. Secrets are never
logged intentionally.

Credentials are read only from the MCP server environment and are never accepted
as tool arguments. Report suspected vulnerabilities privately to
<security@borgels.com>. Do not include API tokens, accounting data, or other
secrets in public GitHub issues.
