/** The sources the checks of comments read: ours, in every language they're written in */
export const SCOPE = [
  'src-app',
  'src-shared',
  'src-bin',
  'src-cli',
  'src-vscode',
  'scripts',
  'cmake',
  '.github',
  'CMakeLists.txt',
  'docs/en',
];

/** Code that isn't ours: third-party sources and test suites, kept as their authors wrote them */
const THIRD_PARTY = [
  /^src-shared\/cpp\/libarchive\/upstream\//,
  /^src-shared\/cpp\/vcpkg-ports\/.*\.(patch|diff|in)$/,
  /^src-shared\/json5\/json5-tests\//,
  /^src-shared\/yaml\/test-suite\//,
  /^src-shared\/toml\/toml-test\//,
  /^src-shared\/xml\/xmlconf\//,
  /^src-shared\/jsonpath\/cts\//,
  /^src-shared\/html\//,
  /^src-shared\/unicode\//,
  /^src-shared\/encodings\/data\//,
  /(^|\/)node_modules\//,
];

/** Whether a file of the scope is third-party, by its path from the repository's folder */
export const isThirdParty = file => THIRD_PARTY.some(p => p.test(file));
