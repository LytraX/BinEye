# The JSONPath Compliance Test Suite

RFC 9535's compliance suite, as data: the engine's runner reads `cts.json`
(`src-shared/cpp/bitsmixer/tests/jsonpath_tests.cpp`); no code of the suite is used.

- **From:** https://github.com/jsonpath-standard/jsonpath-compliance-test-suite, `cts.json` at
  commit `20ebdcce5008c8a777ee9c80ad853ecf606950b5` (2026-10-14), with its `LICENSE` and `NOTICE`.
- **Downloaded:** 2026-11-20.
- **Licence:** BSD-2-Clause (`LICENSE`), compatible with BinEye's AGPL-3.0.
- **Cases:** 715. Every one passes but the 50 that call `match()` or `search()`: they need
  I-Regexp (RFC 9485), which comes with the regex engine (batch 2b); the runner counts them apart
  ("wait for I-Regexp"), never as passed. ENGINE.md, "JSONPath".
