---
name: live-debugging
description: Troubleshoot this node package running on the Sentinel n8n dev rig — read container logs, run the smoke workflow, exercise a node against live Zoho with a throwaway workflow, decode Zoho API errors. Use when the node is "failing on the rig", on throttle/OAuth errors at runtime, or when asked to "smoke test", "check executions" or "test it live".
---

# Live Debugging on the Dev Rig

The rig is the `n8n` container on Sentinel (see `deploy-to-dev-rig`). Run the
commands below on Sentinel itself; from another Mac, `ssh sentinel` first and
run them there (they redirect to local files).

| Fact | Value |
|---|---|
| Container | `n8n` (n8n 2.50.5, SQLite DB) |
| Zoho credential | "Zoho account 2", type `zohoApi`, id `JBfq5bVxHbTDNx1A`, **EU** data centre |
| Custom node types | `CUSTOM.<name>` — e.g. `CUSTOM.zohoBigin`, `CUSTOM.zohoTasks` |
| Smoke workflow | "My workflow", id `1NofdJf77sbX6PRK` — Bigin `listContacts` (read-only) |

## Reading logs

```bash
docker logs --since 10m n8n 2>&1 | grep -iE "error|throttle|unauthorized|ECONNREFUSED"
docker logs --since 5m n8n 2>&1 | grep -iE "error loading|failed to load" || true   # after a deploy
```

- `error loading` / `failed to load` — bad deploy (stale or missing dist files); redeploy per `deploy-to-dev-rig`.
- `401` / `unauthorized` — OAuth signing problem; read `codebase-gotchas` (tokenType quirk) before touching credential code.
- Zoho throttle messages — see the run-twice rule below.

## Running a workflow from the CLI

`n8n execute` inside the running container collides with the live instance's
task broker on port 5679, so give it another port. `--file` no longer works;
only `--id`.

```bash
docker exec -e N8N_RUNNERS_BROKER_PORT=5699 n8n n8n execute --id 1NofdJf77sbX6PRK --rawOutput > out.txt 2>&1; echo "exit: $?"
grep -cE '"status":\s*"error"|NodeApiError|NodeOperationError' out.txt || true   # expect 0
```

Success needs **both** `exit: 0` and a printed error count of `0` (the
`|| true` only stops `grep -c` from failing the shell; read the number). `--rawOutput` prints
broker/runner log lines before the JSON; parse from the first `{` with a
streaming decoder (`json.JSONDecoder().raw_decode`), since a failed run appends
a second JSON document. Node results are under
`data.resultData.runData.<node name>[0]` (`executionStatus`, `data.main[0]`, `error`).

**Run-twice rule:** token-refresh and throttle fixes must pass two consecutive
runs. The first can succeed on a cached token; the second exposes refresh-path bugs.

## Testing another node live

There is no smoke workflow for Tasks, Email, Sheets, Billing or Calendar. Write
a throwaway workflow (Manual Trigger → the node, `credentials: {"zohoApi":
{"id": "JBfq5bVxHbTDNx1A", "name": "Zoho account 2"}}`), give it a fixed id and
a name ending "delete me", import it and run it. Import overwrites any workflow
with the same id, so first confirm the id is unused:

```bash
if list=$(docker exec n8n n8n list:workflow) && [ -n "$list" ]; then
  printf '%s\n' "$list" | grep -q '^<that id>|' && echo IN-USE || echo free
else
  echo LIST-FAILED
fi
```

Import only when it prints `free`.

```bash
docker cp wf.json n8n:/tmp/wf.json
docker exec n8n n8n import:workflow --input=/tmp/wf.json
docker exec -e N8N_RUNNERS_BROKER_PORT=5699 n8n n8n execute --id <that id> --rawOutput
```

Re-importing the same id overwrites it, so one throwaway workflow serves a whole
session. The CLI cannot delete workflows and the 1Password n8n API key returns
401 on Sentinel, so ask Marcel to archive it in the UI when you are done.
Clean up any records a live test creates (create → verify → delete).

To reach a Zoho endpoint the nodes don't cover (e.g. `GET /api/accounts` for a
Mail account id), use an `n8n-nodes-base.httpRequest` node with
`authentication: predefinedCredentialType` and `nodeCredentialType: zohoApi`.

## Decoding Zoho errors

Bigin/CRM error shape:

```json
{"data": [{"code": "INVALID_TOKEN", "message": "...", "status": "error"}]}
```

- `INVALID_TOKEN` / 401 — access token rejected. If it recurs after refresh, suspect the signing path (`codebase-gotchas`: tokenType quirk).
- "too many requests" / throttle — Zoho rate limit, usually a token-refresh storm. Refresh must go through n8n's `requestOAuth2`, not per request.
- Billing/Subscriptions and Mail return `{status: {code, description}}` or `{code, message}` at the top level instead.
- Mail send `553 Relaying disallowed. Invalid Domain` — the rig account's send-from domain is unvalidated in Zoho Mail; an account setting, not a node bug.
- A call to `mail.zoho.com` (or another non-EU host) failing while the `.eu` host works — a hardcoded region; the rig credential is EU.

**Backoff caveat:** Bigin requests retry 3 times with backoff. A revoked
refresh token therefore fails *slowly* (~3 attempts per call) — a workflow that
suddenly takes much longer before erroring often means dead credentials, not a
performance bug.
