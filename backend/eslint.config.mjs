import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';
import prettierConfig from 'eslint-config-prettier';

export default tseslint.config(
  // files ESLint should never look at all (global exclusion)
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'src/generated/**'] },

  // Eslint's and typescript-eslint's baseline correctness rules
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // CommonJS tool configs (jest.config.js, global-setup.cjs, ...)
  {
    files: ['**/*.js', '**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        module: 'readonly',
        require: 'readonly',
        __dirname: 'readonly',
        process: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true, // enables type-aware linting
        tsconfigRootDir: import.meta.dirname,
      },
    },

    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { project: './tsconfig.json' },
      },
      'boundaries/elements': [
        // IMS's architecture declaration
        { type: 'shared', pattern: 'src/shared/**' },
        { type: 'infra', pattern: 'src/infra/**' },
        { type: 'workers', pattern: 'src/workers/**' },
        { type: 'module', pattern: 'src/modules/*', capture: ['moduleName'] },
      ],
    },
    rules: {
      // Unified v7 dependency + public entry-point policies (zero deprecation warnings)
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            // Every module can use shared + infra (file by file)
            {
              from: { element: { type: 'module' } },
              allow: { to: { element: { type: ['shared', 'infra'] } } },
            },

            // A module can use its own internal files
            {
              from: { element: { type: 'module' } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    captured: { moduleName: '{{from.element.captured.moduleName}}' },
                  },
                },
              },
            },

            // Every module can use identity and notifications through their public index.ts only
            {
              from: { element: { type: 'module' } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    captured: { moduleName: ['identity', 'notifications'] },
                    fileInternalPath: 'index.ts',
                  },
                },
              },
            },

            // alerts -> incidents, appService (through public index.ts only)
            {
              from: { element: { type: 'module', captured: { moduleName: 'alerts' } } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    captured: { moduleName: ['incidents', 'appService'] },
                    fileInternalPath: 'index.ts',
                  },
                },
              },
            },

            // incidents -> appService (escalation chain), notifications
            {
              from: { element: { type: 'module', captured: { moduleName: 'incidents' } } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    captured: { moduleName: ['appService', 'notifications'] },
                    fileInternalPath: 'index.ts',
                  },
                },
              },
            },

            // ai -> knowledge (through public index.ts only)
            {
              from: { element: { type: 'module', captured: { moduleName: 'ai' } } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    captured: { moduleName: 'knowledge' },
                    fileInternalPath: 'index.ts',
                  },
                },
              },
            },

            // Workers are composition code: they may use shared/infra/workers freely and modules via index.ts
            {
              from: { element: { type: 'workers' } },
              allow: {
                to: [
                  { element: { type: ['shared', 'infra', 'workers'] } },
                  { element: { type: 'module', fileInternalPath: 'index.ts' } },
                ],
              },
            },

            // infra and shared stay free of business modules
            {
              from: { element: { type: 'infra' } },
              allow: { to: { element: { type: ['shared', 'infra'] } } },
            },
            {
              from: { element: { type: 'shared' } },
              allow: { to: { element: { type: 'shared' } } },
            },
          ],
        },
      ],
    },
  },

  prettierConfig, // must load last, so it can turn off conflicting rules.
);
