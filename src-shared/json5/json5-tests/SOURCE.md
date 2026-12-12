# json5-tests' files

Parse JSON's JSON5 suite (task 127), as data: the engine's runner reads it
(`src-shared/cpp/bitsmixer/tests/suite_tests.cpp`, `runJson5Suite`); no code of the suite is used or
run (its `.js` files are inputs that must be refused, never scripts).

- **From:** https://github.com/json5/json5-tests, branch `master` at commit
  `ceb24d4080137d70833f86c25659c1331b80a387` (2026-02-20): every `.json`, `.json5`, `.js` and `.txt`
  file, byte for byte, in its folders, with its `LICENSE.md`. Its `.errorSpec` files, its README and
  its dot files are left out.
- **Downloaded:** 2026-11-22.
- **Licence:** MIT, Aseem Kishore and the JSON5 contributors (`LICENSE.md`), compatible with
  BinEye's AGPL-3.0.
- **What's here:** 114 files. The extension says what's expected (the suite's README): `.json`
  (26) is valid JSON and so valid JSON5; `.json5` (57, two of them in `todo/`, Unicode names) is
  valid JSON5; `.js` (6) is ECMAScript JSON5 refuses; `.txt` (25) is invalid.
- **The expected results** (`cases.json`): from `scripts/bitsmixer/json5-oracle.py`, a JSON5
  reader of its own written from the spec in Python's standard library: each valid file's record
  (its sha256), its Comments output's and its JSON as Format JSON writes it (null for Infinity and
  NaN, which Format refuses); `strict` says whether strict JSON reads a `.json` file too
  (`comments/irregular-block-comment.json` holds a comment, so it doesn't).
- **Results:** 83 of 83 valid files equal the oracle's (records and JSON, in steps of 1, 7 and 4096
  bytes); 31 of 31 invalid files refused; 26 of 26 `.json` files as strict JSON as the oracle says.
