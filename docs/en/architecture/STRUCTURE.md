# `src-shared/typescript`'s structure

The TypeScript the app, the VS Code extension, the scripts and the tests share (task 152).

```
src-shared/typescript/
  tools/
    words/            Words' shared code (domain/)
    bitsmixer/        BitsMixer's: the op spec and texts, values, the engine client, the web and
                      VS Code protocols, the self-test, records, links, encodings
  format/
    common/           what every document format uses: int-value.ts (readInt, maskInt,
                      intToHex), int-schema.ts (IntSchema, SafeIntSchema)
    words/            Words' document format (*.words.bineye)
    bitsmixer/        BitsMixer's document format (*.bitsmixer.bineye)
    session/          the app's session (app-wide)
    vscode-view/      the VS Code view state (app-wide)
  data-access/ domain/ host/ services/ theme/ ui/ utils/    app-wide
```

## The rule

- Code one tool uses goes in `tools/<tool>/`.
- Code two tools or the app use goes in a top-level folder.
- Each document format goes in `format/<tool>/`.
- What the formats share goes in `format/common/`: an integer in any document is read by `readInt`
  (a safe JSON integer, or a decimal, `0x`, `0b` or `0o` string) and written by the format's own
  rule (Words: `intToHex`; BitsMixer: JSON numbers, and past 2^53 `intToHex` for an op's `int`
  parameter).

The aliases follow the folders: `@shared/tools/bitsmixer/…`, `@shared/format/words`,
`@shared/format/common/int-value`. There are no aliases or re-exports for older paths.

## The format folders

Each folder names a part the same way where both formats have it, and has no part it doesn't need.

| Part | `format/words/` | `format/bitsmixer/` |
| --- | --- | --- |
| The schema and its types | `schema.ts` (`DocumentV2Schema`; was `v2.ts`) | `schema.ts` (`ManifestSchema`; was `manifest.ts`) |
| Detect | `detectDocumentVersion` in `parse.ts`: the version of a parsed document | `detect.ts`: `detectFileKind`, the tool from a file's first bytes |
| Read | `parse.ts`: `parseDocument` | `codec.ts`: `parseManifest` |
| Write | `serialize.ts`: `serializeDocument`, `toDocumentJson` | `codec.ts`: `serializeManifest` |
| The new document | `new-document.ts`: `createEmptyDocument`, `createNumberSheet` | `codec.ts`: `createManifest`, `newDocumentId` |
| The exports | `index.ts` | `index.ts` |
| Words' only | `upgrade-v1.ts`: v1 to v2 (the frozen v1 schema is `format/__frozen__/`) | |
| BitsMixer's only | | The sources, embedded ones among them (`EmbeddedFileSchema`, `EmbeddedDataSchema`, `isEmbedded`, in `schema.ts`); the container (ZIP) is the engine's (`container.cpp`, bitsmixer/DOCUMENT.md) |

BitsMixer's read, write and new document share `codec.ts`: the task moved files, not code between
them.
