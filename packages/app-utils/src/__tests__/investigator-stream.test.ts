import { afterEach, expect, it, vi } from 'vitest';
import { runInvestigation, type LoopEvent } from '../agent-loop.js';
import { applyLoopEvent, type InvestigatorTranscriptEntry } from '../investigator/transcript.js';

afterEach(() => vi.unstubAllGlobals());

function interrupted(frame: object) {
  const data = new TextEncoder().encode(JSON.stringify(frame) + '\n');
  return new Response(new ReadableStream({
    start(controller) { controller.enqueue(data); },
    pull(controller) { controller.error(new TypeError('network error')); },
  }));
}

const call = { role: 'assistant', tool_calls: [{ id: '1', function: { name: 'run_search', arguments: '{}' } }] };

async function run(reply: (attempt: number) => Response, controller = new AbortController()) {
  const requests: string[] = [];
  const events: LoopEvent[] = [];
  let transcript: InvestigatorTranscriptEntry[] = [];
  vi.stubGlobal('window', { CRIBL_API_URL: '/api/v1' });
  vi.stubGlobal('fetch', async (url: string, { body }: { body: string }) => {
    if (url.endsWith('/ai/event')) return new Response();
    return reply(requests.push(body));
  });
  const executeToolCall = vi.fn(async () => ({ id: '1', name: 'run_search', content: 'prior evidence' }));
  await runInvestigation({
    sessionId: 'test', initialMessages: [{ role: 'user', content: 'What changed?' }],
    toolDefinitions: [], buildContext: () => ({}), maxTurns: 2,
    executeToolCall, signal: controller.signal,
    onEvent(event) {
      events.push(event);
      transcript = applyLoopEvent(transcript, event);
    },
  });
  return { requests, events, transcript, executeToolCall };
}

it('retries only the interrupted turn, replacing partial text and keeping completed evidence', async () => {
  const { requests, events, transcript, executeToolCall } = await run((n) => {
    if (n === 1) return Response.json(call);
    if (n === 2) return interrupted({ role: 'assistant', content: 'partial' });
    return Response.json({ role: 'assistant', content: 'complete' });
  });
  expect(requests).toHaveLength(3);
  expect(requests[1]).toContain('prior evidence');
  expect(requests[2]).toBe(requests[1]);
  expect(executeToolCall).toHaveBeenCalledOnce();
  expect(transcript).toMatchObject([{ kind: 'toolCall' }, { kind: 'assistant', content: 'complete' }]);
  expect(events.at(-1)).toMatchObject({ kind: 'done', reason: 'complete' });
});

it.each(['Failed to fetch', 'Failed to fetch (test-workspace.example.com)'])(
  'bounds retries for %s and reports the original turn', async (message) => {
    const result = await run(() => { throw new TypeError(message); });
    expect(result.requests).toHaveLength(2);
    expect(result.events.at(-1)).toMatchObject({ kind: 'error', error: { message: expect.stringContaining('turn 1') } });
  },
);

it('does not retry a canceled request', async () => {
  const controller = new AbortController();
  const result = await run(() => {
    controller.abort();
    throw new TypeError('network error');
  }, controller);
  expect(result.requests).toHaveLength(1);
  expect(result.events.at(-1)).toEqual({ kind: 'done', reason: 'aborted' });
});

it.each([
  () => new Response('Bearer token has expired', { status: 500 }),
  () => new Response('Forbidden', { status: 403 }),
  () => new Response('Failed to fetch (test-workspace.example.com)', { status: 502 }),
  () => interrupted(call),
  () => interrupted({ role: 'tool', content: 'server result' }),
])('does not replay an HTTP error or a tool-bearing response', async (reply) => {
  const result = await run(reply);
  expect(result.requests).toHaveLength(1);
  expect(result.events.at(-1)?.kind).toBe('error');
  expect(result.executeToolCall).not.toHaveBeenCalled();
});
