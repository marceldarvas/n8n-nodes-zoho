---
name: deploy-to-dev-rig
description: Build and deploy this node package to the Sentinel n8n dev rig, verify the deploy landed, and roll it back. Use when asked to "deploy", "push to the rig", "install the node", "test this on the dev server", or after any build that must be exercised against live Zoho APIs.
---

# Deploy to the Dev Rig

The rig is the `n8n` container on **Sentinel** (`docker.n8n.io/n8nio/n8n:2.50.5`,
volume `n8n-zoho-dev` at `/home/node/.n8n`). It holds the Zoho OAuth credential
("Zoho account 2", **EU** data centre), so any live-API test happens here.
Run `hostname`: on `sentinel.local`, use the commands below directly. From
another Mac, the README's "Deploy to the Sentinel dev container" section has the
`scp` + `ssh sentinel` variant.

## Before deploying: whose build is running?

The container may run a build nobody committed (e.g. Bigin work in progress).
Deploying a clean tree replaces it. Compare checksums first:

```bash
docker exec n8n sha256sum /home/node/.n8n/custom/n8n-nodes-zoho/dist/nodes/ZohoBigin.node.js
npm run build && shasum -a 256 dist/nodes/ZohoBigin.node.js
```

If they differ and you did not deploy the running build, ask Marcel before
replacing it, and copy it to the host first so a recreated container cannot
lose it:

```bash
docker cp n8n:/home/node/.n8n/custom/n8n-nodes-zoho <scratchpad>/rig-backup/
```

## Deploy

`docker cp` merges into existing directories and never deletes stale files, so
the old install is moved aside first. The backup goes to `/tmp` inside the
container: a sibling under `custom/` would load as a second package. Copy only
`dist/`, `package.json` and `index.js`.

```bash
npm run build && test -f dist/nodes/ZohoBigin.node.js
docker exec n8n sh -c 'rm -rf /tmp/n8n-nodes-zoho-prev; if [ -d /home/node/.n8n/custom/n8n-nodes-zoho ]; then mv /home/node/.n8n/custom/n8n-nodes-zoho /tmp/n8n-nodes-zoho-prev; fi; mkdir -p /home/node/.n8n/custom/n8n-nodes-zoho'
docker cp dist n8n:/home/node/.n8n/custom/n8n-nodes-zoho/dist
docker cp package.json n8n:/home/node/.n8n/custom/n8n-nodes-zoho/package.json
docker cp index.js n8n:/home/node/.n8n/custom/n8n-nodes-zoho/index.js
docker exec -u root n8n chown -R node:node /home/node/.n8n/custom
docker restart n8n
```

**Redeploying during the same test session:** the first block above would move
your own first build into `/tmp/n8n-nodes-zoho-prev`, overwriting the rollback
copy. Replace in place instead:

```bash
docker exec n8n sh -c 'rm -rf /home/node/.n8n/custom/n8n-nodes-zoho && mkdir -p /home/node/.n8n/custom/n8n-nodes-zoho'
# then the three docker cp lines, chown and restart as above
```

## Verify the deploy landed

```bash
until curl -sf http://localhost:5678/healthz; do sleep 2; done      # {"status":"ok"}
docker exec n8n sha256sum /home/node/.n8n/custom/n8n-nodes-zoho/dist/nodes/ZohoBigin.node.js
shasum -a 256 dist/nodes/ZohoBigin.node.js                           # must match
docker exec n8n test ! -f /home/node/.n8n/custom/n8n-nodes-zoho/nodes/ZohoBigin.node.ts && echo no-sources
docker logs --since 2m n8n 2>&1 | grep -icE "error loading|failed to load"   # 0
```

The package version rarely changes between builds, so the checksum, not the
version, proves the copy landed. To prove a specific change shipped, grep the
deployed `dist/` for a symbol it adds.

## Roll back

```bash
docker exec n8n sh -c 'rm -rf /home/node/.n8n/custom/n8n-nodes-zoho && mv /tmp/n8n-nodes-zoho-prev /home/node/.n8n/custom/n8n-nodes-zoho'
docker restart n8n
```

Then rerun the verify block and confirm the checksum is the one recorded before
the deploy. `/tmp/n8n-nodes-zoho-prev` survives `docker restart` but not a
container recreate; the host-side backup covers that case.

## After deploying

Exercise the change live — see the `live-debugging` skill. Throttle/auth fixes
must pass **two consecutive runs** to count as confirmed.
