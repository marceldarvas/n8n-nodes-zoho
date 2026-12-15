---
name: deploy-to-dev-rig
description: Build and deploy this node package to the Sentinel n8n dev rig, verify the deploy landed, and roll it back. Use when asked to "deploy", "push to the rig", "install the node", "test this on the dev server", or after any build that must be exercised against live Zoho APIs.
---

# Deploy to the Dev Rig

The rig is the `n8n` container on **Sentinel** (`docker.n8n.io/n8nio/n8n:2.50.5`,
volume `n8n-zoho-dev` at `/home/node/.n8n`). It holds the Zoho OAuth credential
("Zoho account 2", **EU** data centre), so any live-API test happens here.
Run `hostname`: on `sentinel.local`, use the commands below directly. From
another Mac, use the README's "Deploy to the Sentinel dev container" section
(`scp` + `ssh sentinel`), or `ssh sentinel` and run these commands there.

## Before deploying: whose build is running?

The container may run a build nobody committed (e.g. Bigin work in progress).
Deploying a clean tree replaces it. Compare the hashes and keep the running one
for the rollback check:

```bash
running=$(docker exec n8n sha256sum /home/node/.n8n/custom/n8n-nodes-zoho/dist/nodes/ZohoBigin.node.js | cut -d' ' -f1)
npm run build
built=$(shasum -a 256 dist/nodes/ZohoBigin.node.js | cut -d' ' -f1)
echo "running $running"; [ -n "$running" ] && [ "$running" = "$built" ] && echo same-build || echo DIFFERENT
```

If it prints `DIFFERENT` and you did not deploy the running build, ask Marcel
before replacing it, and copy it to the host first so a recreated container
cannot lose it. Use a new absolute path in your scratchpad as `BACKUP`; the
`test ! -e` stops `docker cp` from merging into an older backup:

```bash
[ -n "$BACKUP" ] && test ! -e "$BACKUP/n8n-nodes-zoho" && mkdir -p "$BACKUP" \
  && docker cp n8n:/home/node/.n8n/custom/n8n-nodes-zoho "$BACKUP/" \
  && echo BACKUP-OK || echo BACKUP-FAILED
```

Deploy only after `BACKUP-OK`. `BACKUP-FAILED` means `BACKUP` was empty, already
held a backup, or the copy failed; pick a new path and retry.

## Deploy

`docker cp` merges into existing directories and never deletes stale files, so
the old install is moved aside first and the copy only runs if that succeeded.
The backup goes to `/tmp` inside the container: a sibling under `custom/` would
load as a second package. Copy only `dist/`, `package.json` and `index.js`.
If the block fails after the move, the container has an empty or partial
package: run **Roll back** before anything else.

```bash
(
  set -e
  npm run build
  test -f dist/nodes/ZohoBigin.node.js
  docker exec n8n sh -ec 'C=/home/node/.n8n/custom/n8n-nodes-zoho
    rm -rf /tmp/n8n-nodes-zoho-prev
    if [ -d "$C" ]; then mv "$C" /tmp/n8n-nodes-zoho-prev; fi
    test ! -e "$C"; mkdir -p "$C"'
  for f in dist package.json index.js; do docker cp "$f" "n8n:/home/node/.n8n/custom/n8n-nodes-zoho/$f"; done
  docker exec -u root n8n chown -R node:node /home/node/.n8n/custom
  docker restart n8n
)
```

**Redeploying during the same test session:** the block above would move your
own first build into `/tmp/n8n-nodes-zoho-prev`, overwriting the rollback copy.
Replace in place instead, leaving `/tmp/n8n-nodes-zoho-prev` alone:

```bash
(
  set -e
  npm run build
  test -f dist/nodes/ZohoBigin.node.js
  docker exec n8n sh -ec 'C=/home/node/.n8n/custom/n8n-nodes-zoho; rm -rf "$C"; mkdir -p "$C"'
  for f in dist package.json index.js; do docker cp "$f" "n8n:/home/node/.n8n/custom/n8n-nodes-zoho/$f"; done
  docker exec -u root n8n chown -R node:node /home/node/.n8n/custom
  docker restart n8n
)
```

## Verify the deploy landed

```bash
for i in $(seq 1 60); do curl -sf http://localhost:5678/healthz >/dev/null && break; sleep 2; done
curl -sf http://localhost:5678/healthz && echo || echo BOOT-FAILED
deployed=$(docker exec n8n sha256sum /home/node/.n8n/custom/n8n-nodes-zoho/dist/nodes/ZohoBigin.node.js | cut -d' ' -f1)
[ -n "$deployed" ] && [ "$deployed" = "$(shasum -a 256 dist/nodes/ZohoBigin.node.js | cut -d' ' -f1)" ] && echo checksum-ok || echo CHECKSUM-MISMATCH
docker exec n8n test ! -f /home/node/.n8n/custom/n8n-nodes-zoho/nodes/ZohoBigin.node.ts && echo no-sources
docker logs --since 5m n8n 2>&1 | grep -icE "error loading|failed to load" || true   # prints the count; must be 0
```

Read the printed values, not exit codes: a good deploy shows `{"status":"ok"}`,
`checksum-ok`, `no-sources` and `0`.

The package version rarely changes between builds, so the checksum, not the
version, proves the copy landed. To prove a specific change shipped, grep the
deployed `dist/` for a symbol it adds.

## Roll back

The `test -d` runs first, so a missing rollback copy stops the command before
the live install is deleted:

```bash
docker exec n8n sh -ec 'test -d /tmp/n8n-nodes-zoho-prev
  rm -rf /home/node/.n8n/custom/n8n-nodes-zoho
  mv /tmp/n8n-nodes-zoho-prev /home/node/.n8n/custom/n8n-nodes-zoho' && docker restart n8n
```

`/tmp/n8n-nodes-zoho-prev` survives `docker restart` but not a container
recreate. If it is gone, restore from the host backup. The target directory is
removed first, so `docker cp` creates it instead of merging:

```bash
test -f "$BACKUP/n8n-nodes-zoho/package.json" \
  && docker exec n8n rm -rf /home/node/.n8n/custom/n8n-nodes-zoho \
  && docker cp "$BACKUP/n8n-nodes-zoho" n8n:/home/node/.n8n/custom/n8n-nodes-zoho \
  && docker exec -u root n8n chown -R node:node /home/node/.n8n/custom \
  && docker restart n8n
```

Then rerun the verify block and confirm `deployed` equals the `running` hash
recorded before the deploy.

## After deploying

Exercise the change live — see the `live-debugging` skill. Throttle/auth fixes
must pass **two consecutive runs** to count as confirmed.
