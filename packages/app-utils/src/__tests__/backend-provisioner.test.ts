import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createBackendHttpClient, reconcileBackendBatch, resumeSearchHandoff, type SearchReceipt,
} from '../backend-provisioner.js';
import type { ProvisionedSearch } from '../provisioner.js';

const base = '/api/v1/m/default_search/search/saved';
const installationId = 'install-a';
const search = (id: string): ProvisionedSearch => ({
  id, name: 'Demo', description: 'private', query: 'dataset="otel" | count',
  earliest: '-1h', latest: 'now',
  schedule: { enabled: true, cronSchedule: '*/5 * * * *', tz: 'UTC', keepLastN: 2 },
});
const one = search('app__one');
const config = { prefix: 'app__', plan: [one] };
const page = (items: unknown[], totalCount = items.length, offset = 0) =>
  Response.json({ items, count: items.length, totalCount, offset });

function workspace(rows: ProvisionedSearch[] = []) {
  const saved = new Map(rows.map(row => [row.id, row]));
  const receipts = new Map<string, SearchReceipt>();
  const apply = {
    approvedCreates: new Set([one.id]), verifiedLookups: new Set<string>(),
    stillCurrent: vi.fn(async () => true),
    record: vi.fn(async (receipt: SearchReceipt) => { receipts.set(receipt.definition.id, receipt); }),
  };
  const http = vi.fn(async (path: string, init: RequestInit) => {
    const url = new URL(path, 'https://example.invalid');
    if (init.method === 'GET') {
      if (url.pathname === base) return page([...saved.values()]);
      return page([saved.get(url.pathname.split('/').pop()!)]);
    }
    const row = JSON.parse(String(init.body));
    saved.set(row.id, row);
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', http);
  return { saved, http, receipts, apply, installationId };
}
afterEach(() => vi.unstubAllGlobals());

describe('backend saved searches', () => {
  it('defaults to preview without adopting or disclosing definitions', async () => {
    const { http } = workspace([one, search('app__old'), search('elsewhere')]);
    const report = await reconcileBackendBatch(config, { installationId });
    expect(report).toMatchObject({
      state: 'preview', unchanged: 1, obsolete: ['app__old'],
      review: [{ id: one.id, reason: 'unowned' }],
    });
    expect(JSON.stringify(report)).not.toContain('private');
    expect(http).toHaveBeenCalledExactlyOnceWith(base + '?limit=200&offset=0',
      expect.objectContaining({ method: 'GET' }));
  });

  it('resumes 34 creates by rediscovering actual state within each budget', async () => {
    const env = workspace();
    const plan = Array.from({ length: 34 }, (_, i) => search('app__' + i));
    env.apply.approvedCreates = new Set(plan.map(s => s.id));
    const sizes = [];
    for (let i = 0; i < 5; i++) {
      const start = env.http.mock.calls.length;
      const result = await reconcileBackendBatch({ ...config, plan }, env);
      expect(result.requests).toBeLessThanOrEqual(20);
      expect(result.requests).toBe(env.http.mock.calls.length - start);
      sizes.push(result.verified.length);
      expect(result.state).toBe(i === 4 ? 'current' : 'pending');
    }
    expect(sizes).toEqual([9, 9, 9, 7, 0]);
    expect(env.receipts.size).toBe(34);
  });

  it('patches only verified owned definitions and records the readback', async () => {
    const old = { ...one, description: 'old' };
    const env = workspace([old]);
    env.receipts.set(old.id, { installationId, definition: old });
    const result = await reconcileBackendBatch(config, env);
    expect(result.verified).toEqual([one.id]);
    expect(env.http.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET', 'PATCH', 'GET']);
    expect(env.receipts.get(one.id)?.definition).toEqual(one);
  });

  it('stops the whole batch for foreign, edited, obsolete or unapproved searches', async () => {
    const two = search('app__two');
    const env = workspace([one, two, search('app__old')]);
    env.receipts.set(one.id, { installationId: 'other', definition: one });
    env.receipts.set(two.id, { installationId, definition: { ...two, description: 'old' } });
    const report = await reconcileBackendBatch({ ...config, plan: [one, two, search('app__new')] }, env);
    expect(report.state).toBe('review');
    expect(report.review.map(r => r.reason)).toEqual(['unowned', 'edited', 'unapproved']);
    expect(env.http).toHaveBeenCalledTimes(1);
  });

  it('refuses a concurrent edit between the list and the patch', async () => {
    const old = { ...one, name: 'Old' };
    const env = workspace([one]);
    env.receipts.set(one.id, { installationId, definition: old });
    env.http.mockResolvedValueOnce(page([old]));
    await expect(reconcileBackendBatch(config, env)).rejects.toThrow(/verification/);
    expect(env.http).toHaveBeenCalledTimes(2);
  });

  it('stops for a stale generation and does not infer ownership after a lost checkpoint', async () => {
    const env = workspace();
    env.apply.stillCurrent.mockResolvedValueOnce(false);
    expect((await reconcileBackendBatch(config, env)).state).toBe('pending');
    expect(env.saved.size).toBe(0);
    env.apply.record.mockRejectedValueOnce(new Error('checkpoint failed'));
    await expect(reconcileBackendBatch(config, env)).rejects.toThrow('checkpoint failed');
    expect((await reconcileBackendBatch(config, env)).state).toBe('review');
    expect(env.apply.record).toHaveBeenCalledTimes(1);
  });

  it('requires matching readback even after a successful write', async () => {
    const env = workspace();
    env.http.mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(page([{ ...one, name: 'changed' }]));
    await expect(reconcileBackendBatch(config, env)).rejects.toThrow(/verification/);
    expect(env.apply.record).not.toHaveBeenCalled();
  });

  it('keeps verified progress when a later write is rate limited', async () => {
    const env = workspace();
    const two = search('app__two');
    const batch = { ...config, plan: [one, two] };
    env.apply.approvedCreates.add(two.id);
    env.apply.record.mockImplementationOnce(async receipt => {
      env.receipts.set(receipt.definition.id, receipt);
      env.http.mockResolvedValueOnce(new Response(null, { status: 429 }));
    });
    await expect(reconcileBackendBatch(batch, env)).rejects.toMatchObject({ status: 429 });
    expect([...env.receipts.keys()]).toEqual([one.id]);
    expect((await reconcileBackendBatch(batch, env)).verified).toEqual([two.id]);
    expect(env.apply.record).toHaveBeenCalledTimes(2);
  });

  it('follows short pages and refuses truncation, duplicates and malformed responses', async () => {
    const env = workspace();
    env.http.mockResolvedValueOnce(page([search('other')], 2)).mockResolvedValueOnce(page([one], 2, 1));
    expect((await reconcileBackendBatch(config, { installationId })).unchanged).toBe(1);
    expect(env.http.mock.calls[1][0]).toBe(base + '?limit=200&offset=1');
    for (const response of [page([one, one]), page([], 1), page([], 0, 9), Response.json({})]) {
      env.http.mockResolvedValueOnce(response);
      await expect(reconcileBackendBatch(config, env)).rejects.toThrow(/inventory/);
    }
    expect(env.saved.size).toBe(0);
  });

  it('rejects invalid plans, unverified seeds and insufficient budgets before mutations', async () => {
    const env = workspace();
    await expect(reconcileBackendBatch({ ...config, guard: false, plan: [search('other')] }, env)).rejects.toThrow();
    await expect(reconcileBackendBatch({ ...config, seedLookups: [
      { name: 'example', seedQuery: 'print x=1 | export mode=overwrite to lookup example' },
    ] }, env)).rejects.toThrow(/lookups/);
    expect(env.http).not.toHaveBeenCalled();
    await expect(reconcileBackendBatch(config, { ...env, maxRequests: 2 })).rejects.toThrow(/budget/);
    expect(env.saved.size).toBe(0);
  });

  it('never follows caller paths, deletes or writes by default', async () => {
    const { http } = workspace();
    const client = createBackendHttpClient();
    const path = '/m/default_search/search/saved';
    await expect(client.post(path, {})).rejects.toThrow();
    for (const target of ['https://example.invalid', path + '/..', '/api/v1/kvstore/settings', path + '/%2e%2e']) {
      await expect(client.get(target)).rejects.toThrow();
    }
    await expect(createBackendHttpClient({ allowWrites: true }).del(path + '/test')).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
  });

  it.each([403, 429, 503])('stops on %i without retry or response-body leakage', async status => {
    const env = workspace();
    env.http.mockResolvedValueOnce(new Response('private', { status, headers: { 'Retry-After': '30' } }));
    await expect(reconcileBackendBatch(config, env)).rejects.toMatchObject({
      status, retryAfter: '30', message: 'Saved-search request failed (' + status + ')',
    });
    expect(env.http).toHaveBeenCalledTimes(1);
  });
});

describe('single saved-search handoff', () => {
  const owner = { appId: 'app', installationId };
  const native = { ...one, appOwner: owner };
  const plan = { ...config, plan: [one, search('app__other')] };
  function setup() {
    const { http, apply } = workspace();
    const options = { ...owner, id: one.id, verifiedLookups: new Set<string>(),
      stillApproved: vi.fn(async () => true), record: apply.record };
    return { http, options, run: () => resumeSearchHandoff(plan, options) };
  }

  it('recreates just the approved ID and recovers a lost checkpoint without a second POST', async () => {
    const { http, options, run } = setup();
    http.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(page([native])).mockResolvedValueOnce(page([native]));
    options.record.mockRejectedValueOnce(new Error('interrupted'));
    await expect(run()).rejects.toThrow('interrupted');
    expect(await run()).toBe('verified');
    const path = base + '/' + one.id;
    expect(http.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      [path, 'GET'], [base, 'POST'], [path, 'GET'], [path, 'GET'],
    ]);
    expect(JSON.parse(String(http.mock.calls[1][1].body))).toMatchObject(one);
    expect(options.record).toHaveBeenLastCalledWith({ installationId, definition: one });
  });

  it('leaves a failed POST for an explicitly reauthorized retry', async () => {
    const { http, options, run } = setup();
    const missing = () => new Response(null, { status: 404 });
    http.mockResolvedValueOnce(missing()).mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(run()).rejects.toMatchObject({ status: 409 });
    expect(options.record).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(2);
    http.mockResolvedValueOnce(missing()).mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(page([native]));
    expect(await run()).toBe('created');
    expect(options.stillApproved).toHaveBeenCalledTimes(2);
    expect(options.record).toHaveBeenCalledTimes(1);
  });

  it('rejects occupied legacy, foreign and edited IDs', async () => {
    for (const row of [one, { ...native, query: 'edited' },
      { ...native, appOwner: { ...owner, appId: 'other' } },
      { ...native, appOwner: { ...owner, installationId: 'old' } }]) {
      const { http, options, run } = setup();
      http.mockResolvedValueOnce(page([row]));
      expect(await run()).toBe('review');
      expect(http).toHaveBeenCalledTimes(1);
      expect(options.record).not.toHaveBeenCalled();
    }
  });

  it('does not turn an ambiguous inventory, denial or rate limit into a create', async () => {
    for (const response of [page([]), page([one, one]), page([search('wrong')]),
      new Response(null, { status: 403 }), new Response(null, { status: 429 })]) {
      const { http, run } = setup();
      http.mockResolvedValueOnce(response);
      await expect(run()).rejects.toThrow();
      expect(http).toHaveBeenCalledTimes(1);
    }
  });

  it('checks the plan, lookup prerequisites, current approval and owner on readback', async () => {
    const { http, options, run } = setup();
    await expect(resumeSearchHandoff(plan, { ...options, id: 'app__unknown' })).rejects.toThrow();
    await expect(resumeSearchHandoff({ ...plan, seedLookups: [{ name: 'state', seedQuery: 'print a=1' }] },
      options)).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
    const missing = () => new Response(null, { status: 404 });
    http.mockResolvedValueOnce(missing());
    options.stillApproved.mockResolvedValueOnce(false);
    expect(await run()).toBe('expired');
    expect(http).toHaveBeenCalledTimes(1);
    http.mockResolvedValueOnce(missing()).mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(page([one]));
    expect(await run()).toBe('review');
    expect(options.record).not.toHaveBeenCalled();
  });
});
