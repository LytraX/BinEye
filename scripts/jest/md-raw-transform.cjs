// Jest transformer for Vite's `?raw` Markdown imports (the docs the app embeds): a .md file
// becomes a module exporting its own text, like Vite's `?raw` does. The `?raw` query itself is
// dropped by the moduleNameMapper in jest.config.ts.
module.exports = {
  process(sourceText) {
    return {
      code: `module.exports = { __esModule: true, default: ${JSON.stringify(sourceText)} };`,
    };
  },
};
