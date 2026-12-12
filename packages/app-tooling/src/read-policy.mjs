import { isDeepStrictEqual } from 'node:util';

export function checkReadPolicy(manifest, path, includeGetChildren = false) {
  if (typeof path !== 'string' || !/^(\/[a-zA-Z0-9_-]+)+$/.test(path)) {
    throw new Error('Expected a literal policy path');
  }
  const policies = [{ object: path, actions: ['GET'] }];
  if (includeGetChildren) policies.push({ object: path + '/*', actions: ['GET'] });
  if (isDeepStrictEqual(manifest, { policies })) return;
  if (includeGetChildren && isDeepStrictEqual(manifest, { policies: policies.reverse() })) return;
  throw new Error(includeGetChildren
    ? 'Expected only collection and child GET policies for ' + path
    : 'Expected exactly one GET policy for ' + path);
}
