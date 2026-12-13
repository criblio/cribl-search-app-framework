/** Reconcile only saved-search definitions. No browser globals, OAuth, lookup
 * writes, notification management, or deletes. Re-list on every invocation. */
import {
  diffProvisioned, isSameAsPlan, listProvisioned, savedSearchBody,
  savedSearchesPath, validateProvisionerPlan,
  type HttpClient, type ProvisionedSearch, type ProvisionerConfig, type SavedSearchRow,
} from './provisioner.js';
import { ProvisionPlanError } from './provision-guard.js';

export class BackendRequestError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super('Saved-search request failed (' + status + ')');
  }
}

/** Limit callbacks to relative saved-search routes in default_search.
 * Never attach credentials or expose a Leader response body in an error. */
export function createBackendHttpClient(options: {
  signal?: AbortSignal;
  allowWrites?: boolean;
} = {}): HttpClient {
  const base = savedSearchesPath();
  const item = (path: string) => path.startsWith(base + '/') &&
    /^[A-Za-z0-9_-]+$/.test(path.slice(base.length + 1));
  async function call(method: string, path: string, body?: unknown) {
    const allowed = method === 'GET'
      ? item(path) || (path.startsWith(base) && /^\?limit=\d+&offset=\d+$/.test(path.slice(base.length)))
      : options.allowWrites === true &&
        ((method === 'POST' && path === base) || (method === 'PATCH' && item(path)));
    if (!allowed) throw new Error('Unsupported backend saved-search request');
    const response = await fetch('/api/v1' + path, {
      method, signal: options.signal,
      ...(body === undefined ? {} : {
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
    if (!response.ok) throw new BackendRequestError(response.status, response.headers.get('retry-after'));
    if (method !== 'GET') return;
    try {
      return await response.json();
    } catch {
      throw new Error('Invalid saved-search response');
    }
  }
  return {
    get: path => call('GET', path),
    post: (path, body) => call('POST', path, body),
    patch: (path, body) => call('PATCH', path, body),
    del: path => call('DELETE', path),
  };
}

export interface SearchReceipt {
  installationId: string;
  definition: ProvisionedSearch;
}

export interface BackendBatchOptions {
  installationId: string;
  /** Trusted installation records only. A matching prefix is never proof. */
  receipts?: ReadonlyMap<string, SearchReceipt>;
  /** All inventory, preflight, write and readback requests count. Reserve
   * separate capacity for storage and the caller's generation check. */
  maxRequests?: number;
  signal?: AbortSignal;
  /** Omit for a read-only comparison. Caller serializes writers. */
  apply?: {
    approvedCreates: ReadonlySet<string>;
    verifiedLookups: ReadonlySet<string>;
    stillCurrent: () => Promise<boolean>;
    record: (receipt: SearchReceipt) => Promise<void>;
  };
}

export interface BackendBatchReport {
  requests: number;
  unchanged: number;
  create: string[];
  update: string[];
  obsolete: string[];
  verified: string[];
  review: Array<{ id: string; reason: 'unowned' | 'edited' | 'unapproved' }>;
  state: 'preview' | 'pending' | 'review' | 'current';
}

function backendPlan(config: ProvisionerConfig) {
  const desired = typeof config.plan === 'function' ? config.plan() : config.plan;
  const plan = desired.map(row => ({ ...row, schedule: { ...row.schedule } }));
  const validation = validateProvisionerPlan({ ...config, guard: undefined }, plan);
  if (!validation.ok) throw new ProvisionPlanError(validation.problems);
  if (config.notifications || config.notificationTargets ||
      plan.some(row => !/^[A-Za-z0-9_-]+$/.test(row.id) || row.schedule.notifications !== undefined)) {
    throw new Error('Backend batches require simple saved-search IDs and no notification configuration');
  }
  return plan;
}

export interface SearchHandoff {
  appId: string;
  installationId: string;
  id: string;
  verifiedLookups: ReadonlySet<string>;
  signal?: AbortSignal;
  /** Validate trusted approval of this exact server-built definition and
   * installation. The caller holds an exclusive writer lease throughout. */
  stillApproved: (target: SearchReceipt) => Promise<boolean>;
  /** Store idempotently, including after a lost response or checkpoint. */
  record: (receipt: SearchReceipt) => Promise<void>;
}

/** Resume one authorized migration. Never patch, delete or adopt legacy rows.
 * Requires authoritative exact-ID reads and a create-only collection POST. */
export async function resumeSearchHandoff(
  config: ProvisionerConfig,
  options: SearchHandoff,
): Promise<'created' | 'verified' | 'review' | 'expired'> {
  const { id, installationId, appId, signal } = options;
  if (!appId.trim() || !installationId.trim() || !config.prefix.trim() || !id.startsWith(config.prefix)) {
    throw new Error('Expected an app, installation and scoped handoff ID');
  }
  const matches = backendPlan(config).filter(row => row.id === id);
  const want = matches[0];
  if (matches.length !== 1 || !want?.schedule.enabled) {
    throw new Error('Expected exactly one enabled search in the plan for this handoff');
  }
  if (config.seedLookups?.some(seed => !options.verifiedLookups.has(seed.name))) {
    throw new Error('Verify required lookups before a handoff');
  }
  const http = createBackendHttpClient({ allowWrites: true, signal });
  const receipt = () => ({ installationId, definition: { ...want, schedule: { ...want.schedule } } });
  const read = async () => {
    type Owned = SavedSearchRow & { appOwner?: { appId?: string; installationId?: string } };
    const data = await http.get(savedSearchesPath(id)) as { count: number; items: Owned[] };
    if (data?.count !== 1 || !Array.isArray(data.items) || data.items.length !== 1 ||
        data.items[0]?.id !== id) throw new Error('Ambiguous handoff inventory');
    const row = data.items[0];
    return row.appOwner?.appId === appId && row.appOwner.installationId === installationId &&
      isSameAsPlan(want, row);
  };
  const existing = await read().catch(error => {
    if (error instanceof BackendRequestError && error.status === 404) return undefined;
    throw error;
  });
  if (existing === false) return 'review';
  if (await options.stillApproved(receipt()) !== true) return 'expired';
  signal?.throwIfAborted();
  if (existing === undefined) {
    await http.post(savedSearchesPath(), savedSearchBody(want));
    if (!await read()) return 'review';
  }
  await options.record(receipt());
  return existing ? 'verified' : 'created';
}

/** A successful batch is checkpointed by the actual server state and
 * verified receipts. No persisted plan or action cursor is ever executed. */
export async function reconcileBackendBatch(
  config: ProvisionerConfig,
  options: BackendBatchOptions,
): Promise<BackendBatchReport> {
  const { installationId, apply, receipts, maxRequests = 20 } = options;
  if (!installationId.trim() || !config.prefix.trim() ||
      !Number.isSafeInteger(maxRequests) || maxRequests < 1) {
    throw new Error('Expected an installation ID, search prefix and positive request budget');
  }
  const plan = backendPlan(config);
  if (apply && config.seedLookups?.some(seed => !apply.verifiedLookups.has(seed.name))) {
    throw new Error('Verify required lookups before applying saved searches');
  }

  const report: BackendBatchReport = {
    requests: 0, unchanged: 0, create: [], update: [], obsolete: [],
    verified: [], review: [], state: 'preview',
  };
  const http = createBackendHttpClient({ allowWrites: !!apply, signal: options.signal });
  const get = async (path: string) => {
    if (report.requests >= maxRequests) throw new Error('Request budget exhausted during inventory');
    report.requests++;
    return http.get(path);
  };
  const current = await listProvisioned({ ...http, get }, config.prefix, { requireComplete: true });
  const changes: Array<{ want: ProvisionedSearch; previous?: ProvisionedSearch }> = [];
  for (const action of diffProvisioned(plan, current)) {
    if (action.kind === 'delete') {
      report.obsolete.push(action.current.id);
      continue;
    }
    const { id } = action.want;
    if (action.kind === 'noop') report.unchanged++;
    else report[action.kind].push(id);
    if (action.kind === 'create') {
      if (apply && !apply.approvedCreates.has(id)) {
        report.review.push({ id, reason: 'unapproved' });
      } else changes.push({ want: action.want });
      continue;
    }
    const receipt = receipts?.get(id);
    if (receipt?.installationId !== installationId || receipt.definition.id !== id) {
      report.review.push({ id, reason: 'unowned' });
    } else if (!isSameAsPlan(receipt.definition, action.current)) {
      report.review.push({ id, reason: 'edited' });
    } else if (action.kind === 'update') {
      changes.push({ want: action.want, previous: receipt.definition });
    }
  }
  if (!apply) return report;
  if (report.review.length || report.obsolete.length) return { ...report, state: 'review' };

  const readback = async (id: string, expected: ProvisionedSearch) => {
    const data = await get(savedSearchesPath(id)) as { count: number; items: SavedSearchRow[] };
    if (data?.count !== 1 || data.items?.length !== 1 || data.items[0]?.id !== id ||
        !isSameAsPlan(expected, data.items[0])) {
      throw new Error('Saved search changed or failed verification: ' + id);
    }
  };
  for (const { want, previous } of changes) {
    if (report.requests + (previous ? 3 : 2) > maxRequests) {
      if (!report.verified.length) throw new Error('Insufficient request budget for one verified change');
      return { ...report, state: 'pending' };
    }
    if (previous) await readback(want.id, previous);
    if (!await apply.stillCurrent()) return { ...report, state: 'pending' };
    report.requests++;
    if (!previous) await http.post(savedSearchesPath(), savedSearchBody(want));
    else await http.patch(savedSearchesPath(want.id), savedSearchBody(want));
    await readback(want.id, want);
    await apply.record({ installationId, definition: want });
    report.verified.push(want.id);
  }
  return { ...report, state: changes.length ? 'pending' : 'current' };
}
