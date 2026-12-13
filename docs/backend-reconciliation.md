# Backend saved-search reconciliation

Use `@criblio/app-utils/backend-provisioner` from a Cribl app backend with a trusted, server-built `ProvisionerConfig`. Start with read access to the saved-search collection in `default_search`. No browser token or OAuth client is needed. The package supplies no grants, endpoints, storage, or schedules.

```ts
import { reconcileBackendBatch } from '@criblio/app-utils/backend-provisioner';
import type { ProvisionerConfig } from '@criblio/app-utils/provisioner';

export async function preview(config: ProvisionerConfig, installationId: string) {
  return reconcileBackendBatch(config, { installationId });
}
```

Compare `create`, `update`, `unchanged` and `obsolete` with your CLI plan against the same inventory and settings. The report includes IDs and counts. An unchanged search can also appear in `review` because matching content alone proves no ownership. Missing or inconsistent pagination metadata fails the read. The backend enforces the standard plan guards and accepts simple IDs containing letters, digits, underscores and hyphens. Keep notification configuration separate.

## Before enabling writes

1. Review the effective Search permissions and caller identity. Restrict access to the intended installation. Keep preview mode if callers can supply their own definitions, approval records or installation IDs.
2. Serialize all writers, including the CLI. Load trusted `receipts` keyed by search ID. Each receipt stores the installation ID and last verified definition, including query text. Protect this data from browser edits and avoid logging it. Review existing resources individually before adopting them. A prefix is only an inventory filter.
3. Verify required lookup seeds separately and supply their names in `apply.verifiedLookups`. Bind `apply.approvedCreates` to the IDs approved for this plan generation. Recheck that generation in `apply.stillCurrent()` before each write. Stop scheduling a stale generation. Preflight reads cannot prevent concurrent edits between GET and PATCH.
4. Persist each verified receipt durably in `apply.record(receipt)`. Resolve only after the checkpoint succeeds. A lost checkpoint can require manual review on the next run. Never infer successful adoption from a prior attempt.

The optional `apply` object enables collection POST and item PATCH. A single unowned, edited, obsolete or unapproved resource stops the entire batch in `review`. The helper never deletes, seeds lookups, launches jobs or manages notifications. It compares the same managed fields as the CLI.

## Scheduling and recovery

The default `maxRequests` is 20 Search requests per invocation. Reserve separate capacity for storage and generation checks. Inventory must fit in the budget with room for at least one change when needed. A create costs two calls including verification. An update costs three including preflight. Pass an abort signal for your execution deadline.

On `pending`, load the current plan and receipts again on a later invocation. The helper always lists afresh. Only a clean pass returns `current`. The report describes the initial diff and lists successful checkpoints under `verified`.

Errors stop the batch immediately. Inspect `BackendRequestError.status` and `retryAfter`, correct permission failures and respect rate limits before another pass. After an interrupted write, compare the live resource and the last verified receipt before approving any recovery.

Use `@criblio/app-utils/backend-state` for `createStore`, `getCurrentDataset`, `setCurrentDataset` and `subscribeDataset` in query modules shared with a backend. These functions share the browser stores and keep React out of the backend bundle.

## Resume one approved handoff

Use `resumeSearchHandoff(config, options)` only while an authorized migration
is pending. Keep the normal batch behavior for all other reconciliation.
The helper validates the full server plan, then reads only the exact
`options.id`. Other legacy searches can remain in place.

The caller must serialize all writers, verify authoritative item visibility
and confirm that collection POST cannot overwrite an occupied ID. Check
notification bindings and save a backup before the separately confirmed
legacy deletion. The helper performs no deletion. Pass the trusted app and
installation IDs and the verified lookup names. Implement `stillApproved`
to check the exact definition, installation, generation and expiry against
a trusted approval record. A request body or member-writable setting cannot
establish authorization.

Only an exact 404 permits a single POST after approval. The helper checks the
native app and installation owner and managed fields before calling the
idempotent `record` callback. Budget up to three Search calls plus storage.
A retry after an ambiguous response or failed checkpoint can verify and
record an existing replacement without another write.

- `review` means an existing definition or owner conflicts. Stop for review.
- `expired` means approval failed. Do not retry without renewed authorization.
- `created` and `verified` confirm configuration only. Check a fresh scheduled
  job and the intended reader's access to its output before advancing.
- Exceptions stop the handoff. Recheck authorization and live state before
  retrying. Never launch a handoff solely because a search is absent.
