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

## Release

```sh
cmake --preset=release
cmake --build build-release
```
