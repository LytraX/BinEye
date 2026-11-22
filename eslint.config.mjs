import eslint from '@eslint/js';
import reactPlugin from 'eslint-plugin-react';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      'dist/',
      'build/',
      'coverage/',
      '**/*.min.js',
      // json5-tests' files (task 127): data, byte for byte as downloaded, never code to lint or run
      'src-shared/json5/json5-tests/',
    ],
  },

  // Base ESLint rules for all files
  eslint.configs.recommended,

  // React
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    ...reactPlugin.configs.flat.recommended,
  },
  {
    // React 19 with the new JSX transform: React doesn't need to be in scope for JSX
    files: ['**/*.{js,jsx,ts,tsx}'],
    ...reactPlugin.configs.flat['jsx-runtime'],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    ...reactHooksPlugin.configs['recommended-latest'],
  },

  // TypeScript rules for TS files
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      ...tseslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...tseslint.configs.strict,
      ...tseslint.configs.stylistic,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json', './src-vscode/tsconfig.json', './src-shared/tsconfig.json'],
        projectService: true,
        tsconfigRootDir: path.dirname(fileURLToPath(import.meta.url)),
      },
    },
    rules: {
      // Props are typed with TypeScript; runtime propTypes would only repeat that
      'react/prop-types': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-redundant-type-constituents': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
      '@typescript-eslint/no-dynamic-delete': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },

  eslintPluginPrettierRecommended,
  {
    rules: {
      'no-unused-vars': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
  },
  {
    // The shared node canvas library and the crafted controls serve every tool: they never import
    // from Words (docs/en/architecture/node-canvas/README.md)
    files: ['src-app/features/node-canvas/**/*.{ts,tsx}', 'src-app/ui/controls/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // `@/words/...`, `@features/tools/words/...`, or a relative path into it
              // (`../tools/words/...`, `../../features/tools/words/...`)
              regex:
                '^@/words(/|$)|^@features/tools/words(/|$)|^(\\.\\.?/)+(features/)?tools/words(/|$)',
              message:
                'The node canvas library and ui/controls are shared: they never import from Words (features/tools/words).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['experiments/app/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.{mjs,cjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
      },
    },
    rules: {
      'no-console': 'off',
      'no-unused-vars': 'warn',
      'no-undef': 'off',
    },
  }
);
