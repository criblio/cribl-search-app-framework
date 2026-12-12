// Compatibility for pre-SDK apps. Cribl owns the archive and preview protocols.
import { createAppPack as pack } from '@cribl/apps/package';
import { createWriteStream } from 'node:fs';
import { access, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

export { servePackageTgz } from '@cribl/apps/package';

export async function createAppPack({ root = process.cwd(), dev = false } = {}) {
  // Retain the framework's explicit proxy declaration requirement.
  await access(join(root, 'config', 'proxies.yml'));
  return pack(resolve(root), dev);
}

export async function packageApp(root = process.cwd()) {
  const rootDir = resolve(root);
  const pkg = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8'));
  const outputDir = join(rootDir, 'build');
  const artifact = join(outputDir, `${pkg.name || 'app'}-${pkg.version || '0.0.0'}.tgz`);
  await mkdir(outputDir, { recursive: true });
  const { closePromise, stdout } = await createAppPack({ root: rootDir });
  await Promise.all([pipeline(stdout, createWriteStream(artifact)), closePromise]);
  return artifact;
}
