import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { backendScripts, inspectPack } from '../src/inspect.mjs';

const execFileAsync = promisify(execFile);

/**
 * Build an archive in the shape `apps package` emits.
 *
 * Deliberately not built with our own packer: the whole point of these is
 * that the archive is produced by the platform CLI now, so the fixture has
 * to model its layout rather than the one `cribl-app-package` used to make.
 */
async function archive({ backendYaml, bundles = [], extra = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cribl-inspect-backend-'));
  const stage = join(root, 'stage');
  await mkdir(join(stage, 'default'), { recursive: true });
  await mkdir(join(stage, 'static', 'assets'), { recursive: true });
  await writeFile(join(stage, 'static', 'index.html'), '<div id="root"></div>');
  await writeFile(join(stage, 'static', 'assets', 'app.js'), 'console.log(1)');
  await writeFile(join(stage, 'default', 'proxies.yml'), '# none\n');
  const identity = { name: 'fixture-app', version: '1.2.3' };
  await writeFile(join(stage, 'package.json'), JSON.stringify(identity));
  if (backendYaml !== undefined) {
    await writeFile(join(stage, 'default', 'backend.yml'), backendYaml);
  }
  if (bundles.length > 0) {
    await mkdir(join(stage, 'default', 'backend'), { recursive: true });
    for (const bundle of bundles) {
      await writeFile(join(stage, 'default', 'backend', bundle), '// bundle\n');
    }
  }
  for (const [rel, body] of Object.entries(extra)) {
    await mkdir(dirname(join(stage, rel)), { recursive: true });
    await writeFile(join(stage, rel), body);
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(identity));
  const artifact = join(root, 'app.tgz');
  await execFileAsync('tar', ['-czf', artifact, '-C', stage, '.']);
  return { root, artifact, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('backendScripts reads declared bundles and ignores commented caps', () => {
  const yaml = [
    'runtime: js',
    'endpoints:',
    '  - name: hello',
    '    script: backend/hello.js',
    '    # timeout: 30',
    '  - name: tick',
    '    script: "backend/tick.js"',
  ].join('\n');
  assert.deepEqual(backendScripts(yaml), ['backend/hello.js', 'backend/tick.js']);
});

test('backendScripts returns nothing for a manifest declaring no endpoints', () => {
  assert.deepEqual(backendScripts('runtime: js\nendpoints: []\n'), []);
});

test('accepts the four default/ config files and backend bundles', async () => {
  const fx = await archive({
    backendYaml: 'endpoints:\n  - name: hello\n    script: backend/hello.js\n',
    bundles: ['hello.js'],
    extra: { 'default/policies.yml': 'policies: []\n', 'default/schedules.yml': '# none\n' },
  });
  try {
    const report = await inspectPack(fx.artifact, { root: fx.root });
    assert.deepEqual(report.endpoints, ['backend/hello.js']);
  } finally {
    await fx.cleanup();
  }
});

test('an app with no backend at all still passes', async () => {
  const fx = await archive();
  try {
    const report = await inspectPack(fx.artifact, { root: fx.root });
    assert.deepEqual(report.endpoints, []);
  } finally {
    await fx.cleanup();
  }
});

test('rejects a manifest declaring a bundle that was never built', async () => {
  // `apps build` and `apps package` are separate steps, so this really does
  // drift — and the app installs fine, then 404s on its own endpoint.
  const fx = await archive({
    backendYaml: 'endpoints:\n  - name: hello\n    script: backend/hello.js\n',
    bundles: [],
  });
  try {
    await assert.rejects(
      () => inspectPack(fx.artifact, { root: fx.root }),
      /declares backend\/hello\.js but the pack has no default\/backend\/hello\.js/,
    );
  } finally {
    await fx.cleanup();
  }
});

test('rejects a bundle no manifest declares', async () => {
  const fx = await archive({ backendYaml: 'endpoints: []\n', bundles: ['orphan.js'] });
  try {
    await assert.rejects(
      () => inspectPack(fx.artifact, { root: fx.root }),
      /ships backend bundles no manifest declares: default\/backend\/orphan\.js/,
    );
  } finally {
    await fx.cleanup();
  }
});

test('accepts the README apps package copies into the archive root', async () => {
  // `apps package` copies <root>/README.md verbatim, and the platform's own
  // AGENTS.md calls it the customer-facing Marketplace overview — so it is
  // intended to ship. Rejecting it failed release:evidence for every app
  // that wrote one, with no opt-out in the packer or this gate.
  const fx = await archive({ extra: { 'README.md': '# My App\n' } });
  try {
    const report = await inspectPack(fx.artifact, { root: fx.root });
    assert.ok(report.files.includes('README.md'));
  } finally {
    await fx.cleanup();
  }
});

test('still rejects a file outside the known layout', async () => {
  const fx = await archive({ extra: { 'default/secrets.env': 'TOKEN=1\n' } });
  try {
    await assert.rejects(
      () => inspectPack(fx.artifact, { root: fx.root }),
      /unexpected files: default\/secrets\.env/,
    );
  } finally {
    await fx.cleanup();
  }
});

test('still rejects an arbitrary root file', async () => {
  // The widened allow-list names README.md specifically. "Any file at the
  // root" would let a stray .env or notes.txt into a published archive.
  const fx = await archive({ extra: { 'notes.txt': 'scratch\n' } });
  try {
    await assert.rejects(
      () => inspectPack(fx.artifact, { root: fx.root }),
      /unexpected files: notes\.txt/,
    );
  } finally {
    await fx.cleanup();
  }
});

test('accepts the Cribl logo path but rejects stray files inside agents', async () => {
  const logo = await archive({ extra: { 'default/logo.png': 'fixture' } });
  const stray = await archive({ extra: { 'default/agents/demo/.env': 'unexpected' } });
  try {
    await inspectPack(logo.artifact, { root: logo.root });
    await assert.rejects(inspectPack(stray.artifact, { root: stray.root }), /unexpected files/);
  } finally {
    await logo.cleanup();
    await stray.cleanup();
  }
});

test('only accepts agent policies for a complete agent, with explicit methods and safe product paths', async t => {
  const policy = 'default/agents/analyst/policies.yml';
  const siblingFiles = {
    'default/agents/analyst/agent.md': 'Analyze metrics',
    'default/agents/analyst/agent.yml': 'description: Analyze metrics\nmodel: default',
  };
  const valid = 'policies:\n  - object: /m/default_search/search/jobs/*\n    actions: [GET, DELETE]';
  const cases = [
    [{ [policy]: valid }, /Expected exactly one/],
    [{ ...siblingFiles, [policy]: valid + '\npolicies: []' }, /unique/],
    [{ ...siblingFiles, [policy]: valid + '\nother: []' }, /only a policies array/],
    [{ ...siblingFiles, [policy]: valid + '\n    other: true' }, /Invalid agent grant/],
    [{ ...siblingFiles, [policy]: valid.replace('GET, DELETE', '"*"') }, /Invalid agent grant/],
    ...['/', '/*', 'search/jobs', '/apps/a', '/agents/x', '/a/x', '/ai/mcp', '/x/../apps', '/x/{id}']
      .map(path => [{ ...siblingFiles, [policy]: valid.replace('/m/default_search/search/jobs/*', path) },
        /Invalid agent grant/]),
  ];
  for (const [extra, error] of cases) {
    const fx = await archive({ extra });
    t.after(fx.cleanup);
    await assert.rejects(inspectPack(fx.artifact, { root: fx.root }), error);
  }
});

test('limits the pack to one literal, read-only grant', async t => {
  const onlyGetPolicy = '/m/default_search/search/saved';
  const valid = 'policies:\n  - object: ' + onlyGetPolicy + '\n    actions: [GET]\n';
  for (const yaml of [valid, undefined, valid.replace('GET', 'GET, PATCH'), valid.replace('saved', 'saved/*'),
    valid + '  - object: /other\n    actions: [GET]\n']) {
    const fx = await archive({ extra: yaml ? { 'default/policies.yml': yaml } : {} });
    t.after(fx.cleanup);
    const inspecting = inspectPack(fx.artifact, { root: fx.root, onlyGetPolicy });
    if (yaml === valid) await inspecting;
    else await assert.rejects(inspecting, /Expected exactly one/);
  }
});

test('stops before install if the server reports different grants', async t => {
  const { deployApp } = await import('../src/deploy.mjs');
  const onlyGetPolicy = '/search/saved';
  const fx = await archive({ extra: {
    'default/policies.yml': 'policies:\n  - object: /search/saved\n    actions: [GET]\n',
  } });
  t.after(fx.cleanup);
  await writeFile(join(fx.root, '.env'), 'CRIBL_BASE_URL=https://example.invalid\nCRIBL_CLIENT_ID=test\nCRIBL_CLIENT_SECRET=test\n');
  const replies = [{ access_token: 'test' }, { source: 'test' },
    { items: [{ policies: [{ object: onlyGetPolicy, actions: ['GET', 'POST'] }] }] }];
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  await assert.rejects(deployApp({ root: fx.root, artifact: fx.artifact, onlyGetPolicy }), /exactly one GET/);
  assert.equal(mock.mock.callCount(), 3);
  await assert.rejects(deployApp({ requireNoPolicies: true, onlyGetPolicy }), /mutually exclusive/);
});

test('child read permission requires explicit opt-in and exactly the two grants', async t => {
  const { checkReadPolicy } = await import('../src/read-policy.mjs');
  const { deployApp } = await import('../src/deploy.mjs');
  const path = '/m/default_search/search/saved';
  const base = { object: path, actions: ['GET'] };
  const child = { object: path + '/*', actions: ['GET'] };
  const both = { policies: [base, child] };
  const fx = await archive({ extra: { 'default/policies.yml': JSON.stringify(both) } });
  t.after(fx.cleanup);
  await assert.rejects(deployApp({ includeGetChildren: true }), /requires/);
  await assert.rejects(inspectPack(fx.artifact, { root: fx.root, onlyGetPolicy: path }), /exactly one/);
  await inspectPack(fx.artifact, { root: fx.root, onlyGetPolicy: path, includeGetChildren: true });
  checkReadPolicy({ policies: [child, base] }, path, true);
  for (const policies of [[base], [child], [base, base], [base, child, child],
    [base, { ...child, actions: ['GET', 'PATCH'] }], [base, { ...child, object: '/m/*' }]]) {
    assert.throws(() => checkReadPolicy({ policies }, path, true), /collection and child/);
  }
});

test('explicit GET paths match exactly in the archive and server preinstall response', async t => {
  const { checkReadPolicy, readPolicyOption } = await import('../src/read-policy.mjs');
  const { deployApp } = await import('../src/deploy.mjs');
  const paths = ['/search/saved', '/search/saved/*', '/search/datasets/*'];
  const entries = paths.map(object => ({ object, actions: ['GET'] }));
  const flags = { '--only-get-paths': paths.join(',') };
  assert.deepEqual(readPolicyOption(flags), paths);
  for (const extra of [{ '--only-get-policy': paths[0] }, { '--include-get-children': true }]) {
    assert.throws(() => readPolicyOption({ ...flags, ...extra }), /cannot be combined/);
  }
  const manifest = { policies: entries.toReversed() };
  for (const bad of [[], [''], ['/m/*/search'], ['/*'], ['/search/:id'], [...paths, paths[0]]]) {
    assert.throws(() => checkReadPolicy(manifest, bad), /distinct literal/);
  }
  assert.throws(() => checkReadPolicy(manifest, paths, true), /distinct literal/);
  for (const policies of [entries.slice(1), [...entries, entries[0]], [entries[0], entries[1], entries[1]],
    [...entries.slice(0, 2), { ...entries[2], actions: ['GET', 'POST'] }],
    [...entries.slice(0, 2), { ...entries[2], object: '/search/*' }]]) {
    assert.throws(() => checkReadPolicy({ policies }, paths), /specified GET/);
  }
  const fx = await archive({ extra: { 'default/policies.yml': JSON.stringify(manifest) } });
  t.after(fx.cleanup);
  const options = { root: fx.root, artifact: fx.artifact, onlyGetPolicy: paths };
  await inspectPack(fx.artifact, options);
  await writeFile(join(fx.root, '.env'), 'CRIBL_BASE_URL=https://example.invalid\nCRIBL_CLIENT_ID=test\nCRIBL_CLIENT_SECRET=test\n');
  const replies = [{ access_token: 'test' }, { source: 'test' }, { items: [{ policies: entries.slice(1) }] }];
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  await assert.rejects(deployApp(options), /specified GET/);
  assert.equal(mock.mock.callCount(), 3);
});

test('exact mixed grants constrain both the pack and preinstall response', async t => {
  const { deployApp } = await import('../src/deploy.mjs');
  const { checkGrants } = await import('../src/read-policy.mjs');
  const onlyGrants = 'GET+POST:/saved,GET:/saved/*';
  const child = { object: '/saved/*', actions: ['GET'] };
  const entry = { object: '/saved', actions: ['POST', 'GET'] };
  const manifest = { policies: [child, entry] };
  checkGrants(manifest, onlyGrants);
  for (const bad of ['', 'GET:/*', 'GET:/a/*/b', '*:/a', 'get:/a', 'GET+GET:/a',
    'POST:/a,GET:/a', 'GET:/a:1', 'GET:/a,']) {
    assert.throws(() => checkGrants(manifest, bad), /explicit methods/);
  }
  for (const policies of [[child], [child, child], [entry, child, child],
    [entry, { ...child, extra: true }], [entry, { ...child, actions: ['GET', 'GET'] }]]) {
    assert.throws(() => checkGrants({ policies }, onlyGrants), /specified API/);
  }
  const fx = await archive({ extra: { 'default/policies.yml': JSON.stringify(manifest) } });
  t.after(fx.cleanup);
  const options = { root: fx.root, artifact: fx.artifact, onlyGrants };
  await inspectPack(fx.artifact, options);
  await assert.rejects(inspectPack(fx.artifact, { ...options, onlyGrants: 'GET:/saved' }), /specified API/);
  await assert.rejects(deployApp({ ...options, onlyGetPolicy: '/saved' }), /mutually exclusive/);
  await assert.rejects(deployApp({ ...options, requireNoPolicies: true }), /mutually exclusive/);
  await writeFile(join(fx.root, '.env'), 'CRIBL_BASE_URL=https://example.invalid\nCRIBL_CLIENT_ID=test\nCRIBL_CLIENT_SECRET=test\n');
  const replies = [{ access_token: 'test' }, { source: 'test' },
    { items: [{ policies: [child, { ...entry, actions: ['GET', 'POST', 'DELETE'] }] }] }];
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  await assert.rejects(deployApp(options), /specified API/);
  assert.equal(mock.mock.callCount(), 3);
});
