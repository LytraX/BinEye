# BinEye Application

## Development

```sh
cmake --preset=default
cmake --build build
```

Web app checks:

```sh
npm run typecheck  # TypeScript (tsc --noEmit)
npm run check      # type-check, lint (src-app and src-shared) and tests; fails on any error
```

`npm run lint` and `npm test` run the lint and the tests on their own.

## Building the extension

```sh
npm ci --prefix src-vscode   # the extension's own tools (once)
npm run build:vscode         # the app into src-vscode/dist, then src-vscode/out/extension.js
cd src-vscode && npm run vsix     # a .vsix (runs build:vscode again first)
```

How the webview loads the app, its Content Security Policy and the dev server switch
(`BINEYE_DEV_SERVER_URL`): [HOST.md, VS Code](docs/en/architecture/HOST.md#loading-the-app).
Packaging without a repository link, README images and publishing:
[HOST.md, Building the extension](docs/en/architecture/HOST.md#building-the-extension).

## Release

```sh
cmake --preset=release
cmake --build build-release
```
