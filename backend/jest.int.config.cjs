/** Integration tests: require PostgreSQL and Redis (see README, `docker compose up -d postgres redis`). */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: 'test/integration/.*\\.int-spec\\.ts$',
  moduleFileExtensions: ['js', 'mjs', 'json', 'ts'],
  // Prisma's generated client imports './x.js' for TypeScript sources.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  transform: {
    '^.+\\.ts$': '<rootDir>/jest.ts-transform.cjs',
    '^.+\\.mjs$': '<rootDir>/jest.mjs-transform.cjs',
  },
  // Allow Prisma 7's ESM runtime (.mjs) files to be transformed to CJS on Windows & POSIX.
  transformIgnorePatterns: ['node_modules[\\\\/](?!@prisma[\\\\/]client[\\\\/]runtime[\\\\/])'],
  globalSetup: '<rootDir>/test/integration/global-setup.cjs',
  setupFiles: ['<rootDir>/test/integration/env.ts'],
  maxWorkers: 1,
  testTimeout: 30000,
};
