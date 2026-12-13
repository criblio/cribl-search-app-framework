import { isDeepStrictEqual } from 'node:util';

export function readPolicyOption(values) {
  const paths = values['--only-get-paths'];
  if (paths === undefined) return values['--only-get-policy'];
  if (values['--only-get-policy'] || values['--include-get-children']) {
    throw new Error('--only-get-paths cannot be combined with single-path flags');
  }
  return paths.split(',');
}

const literal = /^(\/[a-zA-Z0-9_-]+)+$/;

export function checkReadPolicy(manifest, path, includeGetChildren = false) {
  const list = Array.isArray(path);
  if (list) {
    if (includeGetChildren || !path.length || new Set(path).size !== path.length ||
        [...path].some(p => typeof p !== 'string' || !literal.test(p.replace(/\/\*$/, '')))) {
      throw new Error('Expected distinct literal GET paths with optional trailing /*');
    }
  } else if (typeof path !== 'string' || !literal.test(path)) {
    throw new Error('Expected a literal policy path');
  }

  // Compare every field, including duplicate entries, independent of server order.
  const paths = list ? path : includeGetChildren ? [path, path + '/*'] : [path];
  const expected = paths.map(object => ({ object, actions: ['GET'] }));
  const actual = manifest?.policies;
  if (Array.isArray(actual) && isDeepStrictEqual(manifest, { policies: actual }) &&
      actual.length === expected.length &&
      expected.every(entry => actual.some(item => isDeepStrictEqual(item, entry)))) return;
  if (list) throw new Error('Expected only the specified GET policies');
  throw new Error(includeGetChildren
    ? 'Expected only collection and child GET policies for ' + path
    : 'Expected exactly one GET policy for ' + path);
}
