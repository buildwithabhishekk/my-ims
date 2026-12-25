'use strict';

const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

/**
 * Jest's `globalSetup` runs outside Jest's `moduleNameMapper` and transformer pipeline for
 * transitive imports. Register a scoped `.js -> .ts` resolver and TypeScript CJS compiler hook
 * while running `prepareTestDatabase()` so NodeNext-style `.js` imports resolve to `.ts` helpers.
 */
module.exports = async function globalSetup() {
  const originalResolve = Module._resolveFilename;
  const originalTsHandler = require.extensions['.ts'];

  Module._resolveFilename = function resolveNodeNextTs(request, parent, isMain, options) {
    if (
      typeof request === 'string' &&
      (request.startsWith('./') || request.startsWith('../')) &&
      request.endsWith('.js') &&
      parent &&
      parent.filename
    ) {
      const candidate = path.resolve(path.dirname(parent.filename), request.slice(0, -3) + '.ts');
      if (fs.existsSync(candidate)) {
        return originalResolve.call(this, candidate, parent, isMain, options);
      }
    }
    return originalResolve.call(this, request, parent, isMain, options);
  };

  require.extensions['.ts'] = function compileTs(mod, filename) {
    const source = fs.readFileSync(filename, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        sourceMap: false,
      },
    });
    mod._compile(outputText, filename);
  };

  try {
    const { prepareTestDatabase } = require('../helpers/db-setup.ts');
    await prepareTestDatabase();
  } catch (err) {
    if (err instanceof AggregateError) {
      const details = err.errors.map((e) => e.message || String(e)).join('; ');
      throw new Error(`Integration globalSetup failed (${details})`, { cause: err });
    }
    throw err;
  } finally {
    Module._resolveFilename = originalResolve;
    if (originalTsHandler) {
      require.extensions['.ts'] = originalTsHandler;
    } else {
      delete require.extensions['.ts'];
    }
  }
};
