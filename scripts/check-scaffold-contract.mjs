// The package release and scaffold contract have separate version sequences.
import { SCAFFOLD_SPEC_VERSION } from '@cribl/apps';
import { readFile, readdir, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const app = resolve(import.meta.dirname, '../skeleton');
const sdk = resolve(dirname(createRequire(import.meta.url).resolve('@cribl/apps')), '..');
const read = path => readFile(path, 'utf8');
const installed = JSON.parse(await read(join(sdk, 'package.json'))).version;
const manifest = JSON.parse(await read(join(app, 'package.json')));
assert.equal(manifest.devDependencies['@cribl/apps'], installed, 'Sync the root and skeleton CLI pins');
assert.equal(manifest.cribl.createAppScriptVersion, SCAFFOLD_SPEC_VERSION, 'Run apps upgrade skeleton');
for (const name of ['AGENTS.md', 'CLAUDE.md']) {
  const managed = await read(join(sdk, 'assets', name));
  assert.ok((await read(join(app, name))).includes(managed), `Refresh ${name} with apps upgrade skeleton`);
}
for (const file of await readdir(join(sdk, 'assets/config'))) {
  await access(join(app, 'config', file));
}
console.log(`Verified @cribl/apps ${installed}, scaffold ${SCAFFOLD_SPEC_VERSION}`);
