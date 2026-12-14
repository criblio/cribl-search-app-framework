import { describe, expect, it, vi } from 'vitest';
import { createRunSearchTool } from '../agent-tools.js';
import { assertReadOnlyKql } from '../kql.js';

function tool() {
  const runQuery = vi.fn(async () => [{ count: 1 }]);
  const execute = createRunSearchTool({
    runQuery, assertSafe: assertReadOnlyKql, datasetId: () => 'lab-1',
  });
  const signal = new AbortController().signal;
  const search = (query: string, args = {}) => execute({
    id: 'a', name: 'run_search', arguments: JSON.stringify({ query, ...args }),
  }, signal);
  return { search, runQuery, signal };
}

describe('Investigator search headers', () => {
  it.each(['cribl dataset=lab-1', "DATASET = 'lab-1'", 'dataset="lab-1"'])(
    'normalizes %s before validation, display and execution', async (source) => {
      const { search, runQuery, signal } = tool();
      const body = ' | where msg == "dataset=example" | take 1';
      const result = await search(source + ' earliest=-1h latest=now' + body);
      const query = 'dataset="lab-1"' + body;
      expect(runQuery).toHaveBeenCalledWith(query, '-1h', 'now', 100, signal);
      expect(result.ui).toMatchObject({ query, earliest: '-1h', latest: 'now', rowCount: 1 });
      expect(() => assertReadOnlyKql('dataset=lab-1', ['lab-1'])).toThrow();
    },
  );

  it.each([
    'cribl dataset=wrong', 'dataset=lab-1*', 'dataset=lab-1.other', 'dataset=lab-1 | send',
    'dataset=lab-1 | export to lookup x', 'dataset=lab-1 | union (dataset="other")',
    'dataset=lab-1 | union (dataset=other) // dataset="lab-1"',
    'dataset=lab-1 | where x == "https://example.org" | send',
    'dataset=lab-1 | where v == \'dataset="lab-1"\' | union (dataset=other)',
    'dataset=lab-1 earliest=-3d', 'dataset=lab-1 latest=now latest=now',
    'dataset=lab-1 earliest=-1h;print', 'print x="dataset=lab-1"',
  ])('never submits ambiguous or unsafe input %s', async (query) => {
    const { search, runQuery } = tool();
    expect((await search(query, { earliest: '-1h' })).ui?.error).toBeTruthy();
    expect(runQuery).not.toHaveBeenCalled();
  });

  it('preserves nested explicitly quoted sources, including after Unicode text', async () => {
    const { search, runQuery } = tool();
    await search('dataset=lab-1 | where msg == "🔎" | union (dataset="$vt_results" | take 1)');
    expect(runQuery).toHaveBeenCalledOnce();
  });
});
