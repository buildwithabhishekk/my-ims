'use strict';

const ts = require('typescript');

/**
 * Compiles Prisma 7's ESM runtime `.mjs` files (`@prisma/client/runtime/*.mjs`)
 * into CommonJS so Jest can load them under CJS mode on Node 22.
 */
module.exports = {
  process(sourceText, sourcePath) {
    const { outputText } = ts.transpileModule(sourceText, {
      fileName: sourcePath.replace(/\.mjs$/, '.js'),
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        allowJs: true,
        esModuleInterop: true,
        sourceMap: false,
      },
    });
    return { code: outputText };
  },
};
