/**
 * For a detailed explanation regarding each configuration property, visit:
 * https://jestjs.io/docs/configuration
 */

import type { Config } from 'jest';
import { pathsToModuleNameMapper } from 'ts-jest';
import ts from 'typescript';

const { config: tsconfig } = ts.readConfigFile('./tsconfig.json', path =>
  ts.sys.readFile(path)
) as {
  config: { compilerOptions: { paths: Record<string, string[]> } };
};
const { compilerOptions } = tsconfig;

const config: Config = {
  // All imported modules in your tests should be mocked automatically
  // automock: false,

  // Stop running tests after `n` failures
  // bail: 0,

  // Automatically clear mock calls, instances, contexts and results before every test
  // clearMocks: false,

  // Indicates whether the coverage information should be collected while executing the test
  // collectCoverage: false,

  // An array of glob patterns indicating a set of files for which coverage information should be collected
  // collectCoverageFrom: undefined,

  // The directory where Jest should output its coverage files
  // coverageDirectory: undefined,

  // An array of regexp pattern strings used to skip coverage collection
  // coveragePathIgnorePatterns: [
  //   "\\\\node_modules\\\\"
  // ],

  // Indicates which provider should be used to instrument code for coverage
  coverageProvider: 'v8',

  // A list of reporter names that Jest uses when writing coverage reports
  // coverageReporters: [
  //   "json",
  //   "text",
  //   "lcov",
  //   "clover"
  // ],

  // An object that configures minimum threshold enforcement for coverage results
  // coverageThreshold: undefined,

  // A path to a custom dependency extractor
  // dependencyExtractor: undefined,

  // Make calling deprecated APIs throw helpful error messages
  // errorOnDeprecated: false,

  // The default configuration for fake timers
  // fakeTimers: {
  //   "enableGlobally": false
  // },

  // Force coverage collection from ignored files using an array of glob patterns
  // forceCoverageMatch: [],

  // A path to a module which exports an async function that is triggered once before all test suites
  // globalSetup: undefined,

  // A path to a module which exports an async function that is triggered once after all test suites
  // globalTeardown: undefined,

  // A set of global variables that need to be available in all test environments
  // globals: {},

  // The maximum amount of workers used to run your tests. Can be specified as % or a number. E.g. maxWorkers: 10% will use 10% of your CPU amount + 1 as the maximum worker number. maxWorkers: 2 will use a maximum of 2 workers.
  // maxWorkers: "50%",

  // An array of directory names to be searched recursively up from the requiring module's location
  // moduleDirectories: [
  //   "node_modules"
  // ],

  // An array of file extensions your modules use
  // moduleFileExtensions: [
  //   "js",
  //   "mjs",
  //   "cjs",
  //   "jsx",
  //   "ts",
  //   "mts",
  //   "cts",
  //   "tsx",
  //   "json",
  //   "node"
  // ],

  // A map from regular expressions to module names or to arrays of module names that allow to stub out resources with a single module
  // Generated from the tsconfig `paths`, so the aliases are defined in one place; the two
  // stubs first, because the alias patterns would otherwise map the `?raw` docs imports
  moduleNameMapper: {
    // Vite's `?raw` Markdown imports map to the .md file itself (loaded by md-raw-transform.cjs);
    // first, because the alias patterns would otherwise eat the `?raw` suffix. CSS modules get a
    // stub: a test doesn't need classes
    '^@root/(.*)\\.md\\?raw$': '<rootDir>/$1.md',
    '^@root/(.*)\\.txt\\?raw$': '<rootDir>/$1.txt',
    '\\.module\\.scss$': '<rootDir>/scripts/jest/style-stub.cjs',
    // A plain stylesheet (the start's loader, task 148): nothing for a test
    '\\.css$': '<rootDir>/scripts/jest/style-stub.cjs',
    // BitsMixer's virtual modules (scripts/bitsmixer/vite-plugin-bitsmixer.mjs): the ops read
    // from src-shared/ops/, and no engine assets
    '^virtual:bitsmixer-ops$': '<rootDir>/scripts/jest/bitsmixer-ops.ts',
    '^virtual:bitsmixer-engine$': '<rootDir>/scripts/jest/bitsmixer-engine.ts',
    // The documentation's (scripts/docs/vite-plugin-docs.ts), built in a Node child
    '^virtual:bineye-docs$': '<rootDir>/scripts/jest/bineye-docs.ts',
    '^virtual:bineye-docs/(search|examples)$': '<rootDir>/scripts/jest/bineye-docs-$1.ts',
    // The built-in chains' bundle (Vite globs): a stub tests fill (scripts/jest/)
    '(^|/)engine/builtin-chains$': '<rootDir>/scripts/jest/bitsmixer-builtin-chains.ts',
    // The examples' folders (a Vite glob): read from the disk
    '(^|/)examples-library$': '<rootDir>/scripts/jest/examples-library.ts',
    // The tools' settings sections (a Vite glob): imported by name
    '(^|/)tools/settings-sections$': '<rootDir>/scripts/jest/settings-sections.ts',
    ...pathsToModuleNameMapper(compilerOptions.paths, { prefix: '<rootDir>/' }),
  },

  // An array of regexp pattern strings, matched against all module paths before considered 'visible' to the module loader
  // modulePathIgnorePatterns: [],

  // Activates notifications for test results
  // notify: false,

  // An enum that specifies notification mode. Requires { notify: true }
  // notifyMode: "failure-change",

  // A preset that is used as a base for Jest's configuration
  // preset: undefined,

  // Run tests from one or more projects
  // projects: undefined,

  // Use this configuration option to add custom reporters to Jest
  // reporters: undefined,

  // Automatically reset mock state before every test
  // resetMocks: false,

  // Reset the module registry before running each individual test
  // resetModules: false,

  // A path to a custom resolver
  // resolver: undefined,

  // Automatically restore mock state and implementation before every test
  // restoreMocks: false,

  // The root directory that Jest should scan for tests and modules within
  // rootDir: undefined,

  // A list of paths to directories that Jest should use to search for files in
  // roots: [
  //   "<rootDir>"
  // ],

  // Allows you to use a custom runner instead of Jest's default test runner
  // runner: "jest-runner",

  // The paths to modules that run some code to configure or set up the testing environment before
  // each test: jsdom globals react-router needs (TextEncoder)
  setupFiles: ['<rootDir>/scripts/jest/setup-globals.cjs'],

  // A list of paths to modules that run some code to configure or set up the testing framework before each test
  setupFilesAfterEnv: [
    '@testing-library/jest-dom',
    '<rootDir>/scripts/jest/setup-console.cjs',
    '<rootDir>/scripts/jest/setup-testing-library.cjs',
  ],

  // The number of seconds after which a test is considered as slow and reported as such in the results.
  // slowTestThreshold: 5,

  // A list of paths to snapshot serializer modules Jest should use for snapshot testing
  // snapshotSerializers: [],

  // The test environment that will be used for testing
  testEnvironment: 'jsdom',

  // Options that will be passed to the testEnvironment
  // testEnvironmentOptions: {},

  // Adds a location field to test results
  // testLocationInResults: false,

  // The glob patterns Jest uses to detect test files
  // testMatch: [
  //   "**/__tests__/**/*.?([mc])[jt]s?(x)",
  //   "**/?(*.)+(spec|test).?([mc])[jt]s?(x)"
  // ],

  // An array of regexp pattern strings that are matched against all test paths, matched tests are skipped
  // docs/local holds evidence for task reports (may include copies of old test files); the raw
  // Markdown the app imports lives in docs/en, which must stay resolvable
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/docs/'],
  modulePathIgnorePatterns: ['<rootDir>/docs/local/'],

  // The regexp pattern or array of patterns that Jest uses to detect test files
  // testRegex: [],

  // This option allows the use of a custom results processor
  // testResultsProcessor: undefined,

  // This option allows use of a custom test runner
  // testRunner: "jest-circus/runner",

  // A busy machine (a build beside the tests, several runners on one) runs some tests many times
  // slower than an idle one: past the 5 s default, with nothing wrong
  testTimeout: 30_000,

  // A map from regular expressions to paths to transformers
  transform: {
    // Transpile only (`isolatedModules` in tsconfig.json): `npm run typecheck` type-checks the
    // tests, so ts-jest doesn't again
    '^.+\\.(ts|tsx)$': 'ts-jest',
    '^.+\\.(js|jsx)$': 'babel-jest',
    // the Markdown the app imports `?raw` loads as its text
    '^.+\\.md$': '<rootDir>/scripts/jest/md-raw-transform.cjs',
    // and the plain text it imports `?raw` (the license) the same way
    '^.+\\.txt$': '<rootDir>/scripts/jest/md-raw-transform.cjs',
  },

  // An array of regexp pattern strings that are matched against all source file paths, matched files will skip transformation
  transformIgnorePatterns: [
    // "\\\\node_modules\\\\",
    //  "\\.pnp\\.[^\\\\]+$"
    // ESM-only packages (superjson and its dependencies, and the `marked` marked-react pulls in
    // as an ESM-only nested copy) are transformed by babel-jest
    'node_modules/(?!(nanoid|superjson|copy-anything|is-what|marked|marked-react|lowlight|devlop)/)',
  ],

  // An array of regexp pattern strings that are matched against all modules before the module loader will automatically return a mock for them
  // unmockedModulePathPatterns: undefined,

  // Indicates whether each individual test should be reported during the run
  // verbose: undefined,

  // An array of regexp patterns that are matched against all source file paths before re-running tests in watch mode
  // watchPathIgnorePatterns: [],

  // Whether to use watchman for file crawling
  // watchman: true,
};

export default config;
