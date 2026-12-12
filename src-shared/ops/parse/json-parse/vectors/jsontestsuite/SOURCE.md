# JSONTestSuite's parsing files

Inputs for Parse JSON's vectors (`../jsontestsuite.json`), as data: no code of the suite is used.

- **From:** https://github.com/nst/JSONTestSuite, folder `test_parsing/`, commit
  `1ef36fa01286573e846ac449e8683f8833c5b26a` (2024-11-22).
- **Downloaded:** 2026-11-20, every file checked against its git blob (`git hash-object`): 318 of
  318 equal.
- **Licence:** MIT, Nicolas Seriot (`LICENSE`, beside this file).
- **The names:** `y_` a parser must accept, `n_` it must refuse, `i_` it may do either.
- **The expected results** aren't the suite's: they come from Python's `json` module
  (`scripts/bitsmixer/json-oracle.py`), run apart from the engine. What Parse JSON does with
  each `i_` file is in `../jsontestsuite.json` (`note`) and in ENGINE.md.
