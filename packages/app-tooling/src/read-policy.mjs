import { isDeepStrictEqual } from 'node:util';

export function checkReadPolicy(manifest, path) {
  if (typeof path !== 'string' || !/^(\/[a-zA-Z0-9_-]+)+$/.test(path)) {
    throw new Error('Expected a literal policy path');
  }
  if (!isDeepStrictEqual(manifest, { policies: [{ object: path, actions: ['GET'] }] })) {
    throw new Error('Expected exactly one GET policy for ' + path);
  }
}
