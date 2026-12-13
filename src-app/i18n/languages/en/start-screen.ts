/** The start screen (features/welcome). The examples' texts are beside them (features/examples) */
export default {
  tagline: 'View, compute and transform binary data.',
  start: 'Start',
  kinds: {
    number: { title: 'Numbers', line: 'bits, bases, floats, colours' },
    calculator: { title: 'Calculator', line: 'wire numbers through operations' },
    bitsmixer: { title: 'BitsMixer', line: 'decode, encrypt, parse, inspect' },
  },
  openFile: 'Open a file…',
  examples: 'Examples',
  allKinds: 'All',
  exampleFailed: 'The example couldn’t be opened',
  about: 'About',
  // Markdown
  aboutText:
    'BinEye shows integers bit by bit, from 8 to 1024 bits, computes with them on calculator sheets, and takes bytes apart in BitsMixer.\n\nIt runs on Windows, macOS and Linux, in VS Code and in the browser, and works offline. Your data never leaves your device.',
  downloads: 'Downloads',
  support: 'Support',
  supportText:
    'Questions, bugs and ideas are welcome in [BinEye on Reddit](https://www.reddit.com/r/LytraX/comments/1ogxnpn/bineye/).\n\nBinEye is **closed source**: it’s developed in a private repository, and outside pull requests aren’t accepted.',
};
