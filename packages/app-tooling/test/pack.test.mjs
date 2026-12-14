import assert from 'node:assert/strict';
import { SCAFFOLD_SPEC_VERSION } from '@cribl/apps';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inspectPack } from '../src/inspect.mjs';
import { packageApp } from '../src/pack.mjs';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'cribl-app-tooling-'));
  await mkdir(join(root, 'dist', 'assets'), { recursive: true });
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(join(root, 'dist', 'index.html'), '<div id="root"></div>');
  await writeFile(join(root, 'dist', 'assets', 'app.js'), 'console.log("app")');
  await writeFile(join(root, 'config', 'proxies.yml'), '# no external proxies\n');
  await writeFile(join(root, 'package.json'), JSON.stringify({
    name: 'fixture-app',
    version: '1.2.3',
    displayName: 'Fixture',
    scripts: { unsafe: 'ignored' },
    dependencies: { unsafe: 'ignored' },
  }));
  return root;
}

test('compatibility API ships the official scaffold metadata and agent files', async () => {
  const root = await fixture();
  try {
    const agent = join(root, 'config', 'agents', 'analyst');
    await mkdir(agent, { recursive: true });
    await writeFile(join(agent, 'agent.md'), 'Analyze metrics');
    await writeFile(join(agent, 'agent.yml'), 'description: Analyze metrics\nmodel: default');
    await writeFile(join(agent, 'policies.yml'), [
      'policies:',
      '  - object: /m/default_search/search/jobs',
      '    actions: [POST]',
      '  - object: /m/default_search/search/jobs/*/results',
      '    actions: [GET]',
    ].join('\n'));
    await writeFile(join(root, 'config', 'policies.yml'),
      'policies:\n  - object: /m/default_search/search/datasets/*\n    actions: [GET]\n');
    const artifact = await packageApp(root);
    const report = await inspectPack(artifact, {
      root, requireEmptyProxies: true, onlyGetPolicy: ['/m/default_search/search/datasets/*'],
    });
    assert.ok(report.files.includes('default/agents/analyst/policies.yml'));
    await assert.rejects(inspectPack(artifact, { root, onlyGetPolicy: ['/m/default_search/search/jobs'] }),
      /Expected only the specified GET policies/);
    assert.equal(report.manifest.cribl.createAppScriptVersion, SCAFFOLD_SPEC_VERSION);
    assert.ok(report.files.includes('default/agents/analyst/agent.yml'));
    assert.ok(report.files.includes('default/agents/analyst/agent.md'));
    assert.equal(report.manifest.name, 'fixture-app');
    assert.equal(report.manifest.version, '1.2.3');
    assert.equal('scripts' in report.manifest, false);
    assert.equal('dependencies' in report.manifest, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('empty-proxy policy is app-selectable and fails closed', async () => {
  const root = await fixture();
  try {
    await writeFile(join(root, 'config', 'proxies.yml'), 'api.example.com:\n  timeout: 1000\n');
    const artifact = await packageApp(root);
    await assert.rejects(
      inspectPack(artifact, { root, requireEmptyProxies: true }),
      /external proxy capability/,
    );
    await inspectPack(artifact, { root, requireEmptyProxies: false });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
