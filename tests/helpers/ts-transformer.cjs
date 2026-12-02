// Jest has no TypeScript transform. babel-jest parses a .ts file only when it
// contains no TypeScript-only syntax, so an API handler that imports a shared
// module from lib/ (api/business/handlers/dashboard.js -> lib/low-stock.ts)
// could not be unit-tested at all: the test suite failed to load with
// "Cannot use import statement outside a module".
//
// esbuild is already a dependency — the Cloudflare Worker bundle is built with
// it — so it is the transformer. No new package, and the same parser the
// production bundle uses.
const { transformSync } = require('esbuild');
const crypto = require('crypto');

module.exports = {
  process(source, filename) {
    const { code } = transformSync(source, {
      loader: filename.endsWith('.tsx') ? 'tsx' : 'ts',
      format: 'cjs',
      target: 'node20',
      sourcefile: filename,
      sourcemap: 'inline',
    });
    return { code };
  },

  getCacheKey(source, filename) {
    return crypto
      .createHash('sha1')
      .update('chitragupta-ts-transformer-1')
      .update(filename)
      .update(source)
      .digest('hex');
  },
};
