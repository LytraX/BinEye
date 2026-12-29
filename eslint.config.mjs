import eslint from '@eslint/js';
import reactPlugin from 'eslint-plugin-react';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import shownValue from './scripts/eslint/shown-value.mjs';

/** The code the tools' monitor sidebars draw or call while they run */
const BM = 'src-app/features/tools/bitsmixer';
const WORDS = 'src-app/features/tools/words';
const SIDEBAR_REACH = [
  `${BM}/features/sidebar/**/*.{ts,tsx}`,
  'src-app/features/node-canvas/monitor-sidebar/**/*.{ts,tsx}',
  ...[
    'hex',
    'text',
    'tree',
    'image',
    'entropy',
    'check',
    'diff',
    'report',
    'lists',
    'query',
    'input-editor',
  ].map(dir => `${BM}/features/${dir}/**/*.{ts,tsx}`),
  `${BM}/features/encoding-picker/**/*.{ts,tsx}`,
  ...[
    'hex-monitor-node.tsx',
    'text-monitor-node.tsx',
    'tree-monitor-node/**/*.{ts,tsx}',
    'monitor-copy-button.tsx',
    'monitor-header.tsx',
    'monitor-size-chip.tsx',
    'monitor-view.tsx',
    'input-icons.ts',
    'node-menu.tsx',
    'regex-field.tsx',
    'record-in-view.tsx',
    'status/**/*.{ts,tsx}',
  ].map(file => `${BM}/features/nodes/${file}`),
  `${BM}/features/save/monitor-save-button.tsx`,
  `${BM}/features/document/history-controls.ts`,
  ...['add-files.ts', 'drop-files.ts', 'file-drop.ts', 'paste-content.ts', 'sheet-keys.ts'].map(
    file => `${BM}/features/sheets/bitsmixer-sheet/${file}`
  ),
  `${BM}/stores/history.ts`,
  `${BM}/stores/row-selection.ts`,
  ...[
    'features/calculator/monitor-sidebar',
    'features/calculator/nodes/monitor',
    'ui/monitors',
    'ui/num-converter-picker',
  ].map(dir => `${WORDS}/${dir}/**/*.{ts,tsx}`),
  `${WORDS}/features/history-controls.ts`,
  `${WORDS}/stores/history.ts`,
  ...[
    'side-panel',
    'tab-strip',
    'menu',
    'popover',
    'edit-popper',
    'flexy-scrollbar',
    'canvas',
    'owner-window',
    'window-portal',
    'controls/hint-tooltip',
    'controls/splitter',
    'controls/text-field',
    'controls/edge-field',
    'controls/edge-frame',
    'controls/bytes-field',
    'controls/number-field',
    'controls/segmented',
    'controls/bits-mapper',
    'controls/borderless-select',
    'controls/color-controls',
    'controls/compact-number/compact-number-view',
    'controls/compact-number/shared',
  ].map(dir => `src-app/ui/${dir}/**/*.{ts,tsx}`),
  'src-app/ui/copy-feedback.tsx',
  'src-app/ui/clipboard.ts',
  'src-app/features/node-canvas/geometry/use-row-drag.ts',
  'src-app/features/history/**/*.{ts,tsx}',
];
/**
 * A path into the app from the shared code, but for the texts (`@i18n`, `src-app/i18n/`): by any of
 * tsconfig.json's aliases of `src-app`, or a relative path
 */
const INTO_APP =
  '^@/|^@(assets|domain|features|services|styles|ui|utils)(/|$)|^(@root|\\.\\.?)/(.*/)?src-app/(?!i18n/)';
const REACT = '^(react|react-dom|react-icons)(/|$)';
const FROM_APP_MESSAGE =
  'The shared code never imports from the app: move what both need to src-shared/typescript (docs/en/architecture/STRUCTURE.md).';
const REACT_MESSAGE =
  'The shared code runs without a page: React belongs in the app, or in src-shared/typescript/ui.';
/** `import()`, also as a type, which the rule on imports doesn't read; a slash can't be in a selector */
const inSelector = pattern =>
  ['ImportExpression > Literal.source', 'TSImportType Literal']
    .map(node => `${node}[value=/${pattern.replaceAll('/', '\\u002F')}/]`)
    .join(', ');

const OWNER_WINDOW_MESSAGE =
  'The sidebar can be drawn into another window: use useOwnerWindow() or ownerWindowOf(el) from @ui/owner-window, or say why the main page’s is meant (eslint-disable-next-line).';

/** The shared hints say which of a tooltip's words show with *Show tooltips* off */
const DOM_TITLE = {
  selector: 'JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name="title"]',
  message: 'Use hintProps from @ui/controls/hint-tooltip, with help or state.',
};
const JOY_TOOLTIP = {
  selector:
    'ImportDeclaration[source.value="@mui/joy/Tooltip"], ImportDeclaration[source.value="@mui/joy"] > ImportSpecifier[imported.name="Tooltip"]',
  message: 'Use HoverHint or hintProps from @ui/controls/hint-tooltip.',
};

/** A cast there can hide a text's missing key, or a value nobody expected */
const CAST_IN_TEMPLATE = {
  selector: 'TemplateLiteral TSAsExpression',
  message: 'No cast in a template string: give the value its type where it’s declared.',
};

export default tseslint.config(
  {
    ignores: [
      // What git ignores too: a folder missing here is linted by `eslint .`, bundles and all
      '**/node_modules/',
      '**/dist/',
      '**/out/',
      'dist-*/',
      'build*/',
      'coverage/',
      'design/',
      'docs/local/',
      'experiments/',
      'parts/',
      'prime/',
      'snap/',
      'src-tmp/',
      'stage/',
      'vcpkg_installed/',
      '.claude/',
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
      // A block below that sets this rule again replaces it, so each of them lists the cast too
      'no-restricted-syntax': ['error', CAST_IN_TEMPLATE],
    },
  },

  {
    files: ['src-app/**/*.{ts,tsx}', 'src-shared/typescript/ui/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src-app/utils/store/shown-value.ts'],
    plugins: { 'shown-value': shownValue },
    rules: { 'shown-value/new-reader': 'error' },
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
    // from a tool (docs/en/architecture/node-canvas/README.md)
    files: ['src-app/features/node-canvas/**/*.{ts,tsx}', 'src-app/ui/controls/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // `@/words/...`, `@/bitsmixer/...`, `@features/tools/...`, or a relative path into it
              // (`../tools/words/...`, `../../features/tools/words/...`)
              regex:
                '^@/(words|bitsmixer)(/|$)|^@features/tools(/|$)|^(\\.\\.?/)+(features/)?tools(/|$)',
              message:
                'The node canvas library and ui/controls are shared: they never import from a tool (features/tools).',
            },
          ],
        },
      ],
    },
  },
  {
    // The texts are the exception: the command-line program says the app's own sentences, so their
    // keys' type and i18next's options (`i18nOptions`) come from src-app/i18n, where translators
    // find them. The rest of `@i18n` sets up React's hooks, so only a test imports it
    files: ['src-shared/typescript/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: INTO_APP, message: FROM_APP_MESSAGE },
            { regex: REACT, message: REACT_MESSAGE },
            { regex: '^react-i18next$', allowTypeImports: true, message: REACT_MESSAGE },
            {
              regex: '^@i18n(/(?!options$)|$)',
              allowTypeImports: true,
              message: 'Only the type of a text’s key, and i18nOptions of @i18n/options.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: inSelector(INTO_APP), message: FROM_APP_MESSAGE },
        { selector: inSelector(REACT), message: REACT_MESSAGE },
        CAST_IN_TEMPLATE,
      ],
    },
  },
  {
    files: ['src-shared/typescript/**/*.test.{ts,tsx}', 'src-shared/typescript/ui/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [{ regex: INTO_APP, message: FROM_APP_MESSAGE }] },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: inSelector(INTO_APP), message: FROM_APP_MESSAGE },
        CAST_IN_TEMPLATE,
      ],
    },
  },
  {
    // The code the monitor sidebar draws or calls can be drawn into another window (UI.md, "Drawn
    // in another window"): it listens, measures and focuses in the window it's drawn in
    // (`useOwnerWindow()`, `ownerWindowOf(el)` from ui/owner-window), never the global one. A use
    // that is the main page's on purpose says why in an eslint-disable-next-line comment
    files: SIDEBAR_REACH,
    ignores: ['**/*.test.{ts,tsx}', '**/*-test-utils.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['addEventListener', 'removeEventListener', 'getComputedStyle', 'matchMedia'].map(
          property => ({ object: 'window', property, message: OWNER_WINDOW_MESSAGE })
        ),
        ...['addEventListener', 'removeEventListener', 'activeElement', 'body'].map(property => ({
          object: 'document',
          property,
          message: OWNER_WINDOW_MESSAGE,
        })),
      ],
      'no-restricted-globals': [
        'error',
        ...[
          'getComputedStyle',
          'matchMedia',
          'ResizeObserver',
          'MutationObserver',
          'IntersectionObserver',
        ].map(name => ({ name, message: OWNER_WINDOW_MESSAGE })),
      ],
    },
  },
  {
    files: ['src-app/**/*.{ts,tsx}'],
    ignores: ['src-app/ui/controls/hint-tooltip/**', '**/*.test.*', '**/*-test-utils.*'],
    rules: { 'no-restricted-syntax': ['error', CAST_IN_TEMPLATE, DOM_TITLE, JOY_TOOLTIP] },
  },
  {
    files: SIDEBAR_REACH,
    ignores: [
      '**/*.test.{ts,tsx}',
      '**/*-test-utils.{ts,tsx}',
      'src-app/ui/controls/hint-tooltip/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          // An element of another window isn't an instance of this window's classes
          selector:
            'BinaryExpression[operator="instanceof"][right.name=/^(Node|Element|HTML\\w*Element|SVG\\w*Element|Text|Document)$/]',
          message:
            'An element drawn in another window is that window’s: use isNode, isElement or isHTMLElement from @ui/owner-window.',
        },
        {
          selector: 'BinaryExpression[operator="instanceof"][right.name=/^(File|Blob)$/]',
          message:
            'A file dropped in another window is that window’s: use isFile or isBlob from @shared/utils/is-file.',
        },
        CAST_IN_TEMPLATE,
        DOM_TITLE,
        JOY_TOOLTIP,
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
    files: ['**/*.{mjs,cjs}', 'src-vscode/esbuild.js'],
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
