#!/usr/bin/env node
import { parseArgsOrExit } from '../src/cli-args.mjs';
import { packageApp } from '../src/pack.mjs';

const USAGE = `Usage: cribl-app-package

DEPRECATED: use \`apps package\` from @cribl/apps. Packs dist/ and
config/proxies.yml into build/<name>-<version>.tgz. Takes no options.`;

parseArgsOrExit(process.argv.slice(2), {}, { command: 'cribl-app-package', usage: USAGE });

console.warn('cribl-app-package is deprecated. Use apps package from @cribl/apps.');

try {
  const artifact = await packageApp(process.cwd());
  console.log(`Package created: ${artifact}`);
} catch (error) {
  console.error(`Package failed: ${error.message}`);
  process.exit(1);
}
