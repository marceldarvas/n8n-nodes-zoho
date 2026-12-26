# AGENTS.md

Guidance for coding agents working in this repository.

n8n community node package (`n8n-nodes-zoho`) with six nodes — Sheets, Tasks, Billing (Subscriptions), Email, Calendar, Bigin CRM — sharing one OAuth2 credential (`zohoApi`). TypeScript, compiled to `dist/`; n8n loads the paths listed under `"n8n"` in `package.json`.

## Commands

```bash
npm install                      # fresh worktrees have no node_modules
npm run build                    # tsc && gulp (gulp copies nodes/**/*.svg into dist/)
npm run watch                    # tsc --watch
npm run tslint                   # tslint -p tsconfig.json -c tslint.json
npm test                         # jest (ts-jest), tests live in nodes/__tests__/
npx jest nodes/__tests__/GenericFunctions.test.ts   # single file
npx jest -t 'getBiginBaseUrl'                       # single test by name
```

`dist/` is gitignored build output — edit sources and rebuild. `ZohoBilling.test.ts` has a known organizationId failure on master — compare against master before blaming your change.

Node `execute()` tests use `test/executeContext.ts`: a fake n8n context that stubs only `helpers.requestOAuth2` and, like n8n, throws for parameters a node reads without a fallback while they're hidden by `displayOptions`.

## Playbooks — read the file before acting

Each playbook is a Markdown file under `.claude/skills/`. Claude Code loads them as skills; every other agent reads the file directly.

| Read | When |
|---|---|
| `.claude/skills/codebase-gotchas/SKILL.md` | Before any non-trivial change or PR, and whenever auth fails mysteriously |
| `.claude/skills/deploy-to-dev-rig/SKILL.md` | To exercise a build against live Zoho APIs |
| `.claude/skills/live-debugging/SKILL.md` | When the node fails on a rig, or for smoke tests and execution inspection |

## Architecture

### Request layer: `nodes/GenericFunctions.ts`

Every HTTP call goes through `this.helpers.requestOAuth2.call(this, 'zohoApi', options)`; n8n owns token refresh. One helper per API family:

| Helper | Used by | Base URL |
|---|---|---|
| `zohoApiRequest(method, baseURL, uri, body, qs)` | Email, Tasks | passed by caller: Tasks passes `getMailBaseUrl(accessTokenUrl)` with `/api/tasks/…` paths, Email passes `${getMailBaseUrl(accessTokenUrl)}/api`; sends `qs` as a query string and a non-empty `body` as JSON (`json: true`), returns parsed JSON |
| `zohoSheetsApiRequest(method, baseURL, uri, form)` | Sheets | hardcoded `sheet.zoho.eu/api/v2`; every parameter (including `method`) goes in the form body; returns the raw response string, which the node `JSON.parse`s. HTTP-200 error bodies are not detected |
| `zohoSubscriptionsApiRequest(method, uri, body, qs, orgId)` (+ `…AllItems` for pagination) | Billing | `uri` is a full URL: callers build `${getSubscriptionsBaseUrl(accessTokenUrl)}/products/…`; sends `X-com-zoho-subscriptions-organizationid` |
| `zohoCalendarApiRequest(method, endpoint, body, qs)` | Calendar | hardcoded `calendar.zoho.com/api/v1` |
| `zohoBiginApiRequest(method, endpoint, body, qs, headers?, additionalOptions?)` | Bigin | `getBiginBaseUrl(accessTokenUrl)` → `…/bigin/v1`; wraps `executeWithRetry` (up to 3 attempts; retries 429 — honouring `Retry-After` — plus 5xx and network errors; other 4xx fail fast); `additionalOptions` handles `formData` uploads and binary downloads |

**Region** comes from the credential's Access Token URL: `getSubscriptionsBaseUrl` / `getBiginBaseUrl` / `getMailBaseUrl` map `accounts.zoho.{com,eu,in,com.au,com.cn}` to the matching `zohoapis.*` or `mail.zoho.*` host. Sheets and Calendar hardcode their hosts and are single-region.

`zohoApiRequest`, `zohoSubscriptionsApiRequest` and `zohoBiginApiRequest` pass responses through `throwOnErrorStatus`, which turns Zoho's HTTP-200-with-error-code bodies into thrown errors; the Sheets and Calendar helpers do not. Non-2xx responses surface as `NodeApiError` from every helper.

### Nodes

- **Small nodes** (Sheets, Tasks, Email, Calendar): parameters and `execute()` in one file, branching on `operation`.
- **Billing**: parameter definitions split into `nodes/descriptions/{Product,Plan,Addon,Subscription,Invoice,Payment,Customer,Event,Item}Description.ts`, re-exported via `descriptions/index.ts`; `execute()` branches by resource/operation in `ZohoBilling.node.ts`. Customer and subscription lists use a `fixedCollection` named `filters`; each row becomes `qs[filterBy] = filterValue`. On customers, `filterBy: 'custom_field'` becomes `custom_field_${customFieldId}_contains`, and status is `filterBy: 'status'` with value `active` or `inactive`. Invoice list is a separate `filterBy` parameter sent as `qs.filter_by`.
- **Bigin** (`ZohoBigin.node.ts`, ~4k lines): `execute()` resolves `baseUrl` once, then dispatches on `resource` to static handlers `ZohoBigin.handle{Pipeline,Contact,Account,Product,Task,Event,Note}Operations(this, operation, i, baseUrl)`. Parameters live in `descriptions/Bigin*Description.ts`. The `pipeline` resource is Bigin's Deals module: v1 calls `/Deals/...` (`/Pipelines` 404s on v1); `biginModuleApiName` maps `Pipelines` to `Deals`. Tags live in `BiginTagOperations.ts` on API v2.
- **Bigin dynamic dropdowns**: `methods.loadOptions` methods call `ZohoBigin.fetchFieldPicklistOptions(this, module, fieldApiName)`, which reads `/settings/fields?module=…`, prefers `display_value` (localised), and caches in the static `metadataCache` for 1 h under `fields:{Module}:{Field}`. A new picklist means a new `loadOptions` method plus `typeOptions.loadOptionsMethod` on the parameter. Requires scope `ZohoBigin.settings.fields.READ`. Pipeline, Stage, Layout, Tag, Account and Company Type dropdowns live in `BiginDynamicOptions.ts`, cache per request context in `WeakMap`s, and throw an error naming the endpoint and the OAuth scope (`BIGIN_DROPDOWN_SCOPES`) when a load fails.

### Bigin API conventions

Field names are underscore PascalCase (`First_Name`, `Deal_Name`); lookups are `{ "id": "…" }`; request and response payloads wrap records in `data: [...]`; bulk create/update is capped at 100 records; search uses COQL via `POST /coql`. Full reference: `docs/Bigin.md`, `docs/BIGIN_EXAMPLES.md`.

## Conventions

- `tslint.json` is authoritative (`no-any`, `no-default-export`, `only-arrow-functions`, …). Bigin and the retry code in `GenericFunctions.ts` already use `any`; leave existing violations alone unless the task is about them.
- Use `import type` for type-only imports from `n8n-workflow`.
- User input errors → `NodeOperationError`; API failures → `NodeApiError`. Wrap `JSON.parse` of `jsonData` parameters in try/catch.
- Registering a new node means adding its `dist/nodes/*.node.js` path to `package.json` → `n8n.nodes`.
- New Zoho app: follow `docs/ADDING_NEW_ZOHO_APPS.md` / `docs/QUICK_START_NEW_NODE.md`.

## Agent skills

### Issue tracker

GitHub Issues on `marceldarvas/n8n-nodes-zoho` (a fork; never file on the upstream repo). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
