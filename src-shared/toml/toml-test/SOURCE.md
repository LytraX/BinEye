# toml-test's files for TOML 1.0.0

Parse TOML's suite (task 124), as data: the engine's runner reads it
(`src-shared/cpp/bitsmixer/tests/suite_tests.cpp`); no code of the suite is used.

- **From:** https://github.com/toml-lang/toml-test, tag `v2.2.0` (commit
  `ce08da1ddb075d1c7596d663c7fcba9a2ae02c5c`, 2026-04-30): the files its `tests/files-toml-1.0.0`
  lists, from `tests/`, byte for byte, and that list itself (`files-toml-1.0.0`), with its
  `LICENSE`.
- **Downloaded:** 2026-11-21.
- **Licence:** MIT, the TOML authors (`LICENSE`), compatible with BinEye's AGPL-3.0.
- **What's here:** 205 valid `.toml` files, each with its `.json` (toml-test's tagged values:
  `{"type": "integer", "value": "42"}`), and 474 invalid ones. TOML 1.1's additions are not in
  the list, so the parser is held to TOML 1.0.0.
- **The expected results:** a valid file's tagged values must equal its `.json` (floats by value,
  date-times as times) and, in `scripts/bitsmixer/toml-oracle.py --report`, also Python's tomllib
  reading the same file; an invalid file must be refused (tomllib refuses all 474 too).
- **Results:** 205 of 205 valid files equal both; 474 of 474 invalid files are refused.
