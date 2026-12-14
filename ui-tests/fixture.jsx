import React from 'react';
import { createRoot } from 'react-dom/client';
import '@capra/theme/base.css';
import '@capra/theme/fonts.css';
import '@capra/icons/styles.css';
import '@capra/core/styles.css';
import '@criblio/app-utils/styles/base.css';
import { InvestigatorChat, InvestigatorTranscript, ResultTable } from '@criblio/app-utils/investigator';
import MetricsToolCard from '@criblio/app-utils/investigator/metrics-tool-card';
import { SetupPanel } from '@criblio/app-utils/goattown/setup-panel';
import { GoatTownError } from '@criblio/app-utils/goattown';

const rows = Array.from({ length: 21 }, (_, n) => ({
  id: 'duplicate', requests: n, ...(n === 0 ? { meta: { zone: 'west' } } : {}),
}));

function Fixture() {
  switch (location.hash) {
    case '#setup':
      return <SetupPanel agentSlug="example" buildYaml={() => ''}
        createClient={() => ({
          async refreshProtocol() { throw new GoatTownError(401, 'Test service'); },
        })} />;
    case '#tables':
      return <>
        <ResultTable rows={rows.slice(0, 2)} maxRows={2} rowCount={3} />
        <MetricsToolCard ui={{ kind: 'metrics', mode: 'discovery', query: '.catalog', rows }} />
      </>;
    case '#search':
      return <InvestigatorTranscript entries={['done', 'error'].map(status => ({
        kind: 'toolCall', id: status, status,
        call: { function: { name: 'run_search', arguments: JSON.stringify({ query: 'dataset=demo' }) } },
        result: { ui: {
          kind: 'search', query: 'dataset="demo"', earliest: '-1h', latest: 'now',
          durationMs: 5, rows: [], rowCount: 0, error: status === 'error' ? 'Denied' : undefined,
        } },
      }))} />;
    case '#code':
      return <InvestigatorTranscript entries={[{
        kind: 'toolCall', id: 'code', call: { function: { name: 'read_file' } },
        result: { ui: { kind: 'code', body: Array.from({ length: 16 }, (_, i) => 'line ' + i).join('\n') } },
      }]} />;
    default:
      return <InvestigatorChat
        emptyStateTitle="Start an investigation"
        emptyStateSuggestions={['Find traces slower than 5 seconds in the last 15 minutes', 'Find errors']}
        toolDefinitions={[]} buildContext={() => ({})}
        buildSeedPrompt={({ question }) => question}
        executeToolCall={async () => { throw new Error('Unexpected tool call'); }}
      />;
  }
}

if (matchMedia("(prefers-color-scheme: dark)").matches) document.body.classList.add("dark");
createRoot(document.getElementById('root')).render(<Fixture />);
