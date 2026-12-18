const tsJest = require('ts-jest');

const createTransformer = tsJest.createTransformer ?? tsJest.default.createTransformer;
const baseTransformer = createTransformer({
  tsconfig: 'tsconfig.json',
  diagnostics: { ignoreCodes: [151002] },
});

/**
 * Rewrites ESM-only `import.meta.url` to a CommonJS-equivalent file URL before `ts-jest` compiles the file.
 * - Unblocks Prisma 7's generated `src/generated/prisma/client.ts` inside Jest's CommonJS runner
 *   without touching the generated client needed by the production Node ESM runtime.
 * - Side effects: None (pure source string transformation during Jest runs).
 */
function patchImportMetaUrl(sourceText) {
  if (!sourceText.includes('import.meta.url')) return sourceText;
  return sourceText.replaceAll(
    'import.meta.url',
    'require("node:url").pathToFileURL(__filename).href',
  );
}

module.exports = {
  /**
   * Extends `ts-jest`'s cache key with a version salt so Jest never serves pre-patch cached transforms.
   * - Side effects: None.
   */
  getCacheKey(sourceText, sourcePath, options) {
    return `${baseTransformer.getCacheKey(sourceText, sourcePath, options)}:import-meta-cjs-v1`;
  },

  /**
   * Delegates TypeScript compilation to `ts-jest` after patching `import.meta.url` for CommonJS execution.
   * - Side effects: None.
   */
  process(sourceText, sourcePath, options) {
    return baseTransformer.process(patchImportMetaUrl(sourceText), sourcePath, options);
  },
};
