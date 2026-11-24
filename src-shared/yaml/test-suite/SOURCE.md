# The YAML test suite's cases with a JSON form

Parse YAML's suite (task 124), as data: the engine's runner reads it
(`src-shared/cpp/bitsmixer/tests/suite_tests.cpp`); no code of the suite is used.

- **From:** https://github.com/yaml/yaml-test-suite, its `data` branch at commit
  `6ad3d2c62885d82fc349026c136ef560838fdf3d` (2022-01-17, the `v2022-01-17` release's data), and
  its `License` from the `main` branch at `da267a5c4782e7361e82889e76c0dc7df0e1e870`.
- **Downloaded:** 2026-11-21.
- **Licence:** MIT, Ingy döt Net (`LICENSE`), compatible with BinEye's AGPL-3.0.
- **What's here:** every case (a folder, or a folder's numbered sub-folder) that has an `in.json`:
  its `in.yaml` and `in.json`, byte for byte. 282 cases. `cases.json` is ours: each case's id,
  its title (the suite's `===` file), and `"error": true` for the three cases whose folder also has
  an `error` file (9MQT/01, DK95/01, DK95/06): those must be refused.
- **The expected results** are the suite's own `in.json` (one JSON value per document), compared
  as values by the runner (nlohmann's) and again in Python (`scripts/bitsmixer/yaml-oracle.py
  --report`).
- **Results** (rapidyaml 0.16.0): 273 of the 279 JSON forms are equal; the 3 error cases are
  refused; 6 cases that use a tab as separation space are read wrong by ryml itself, the same way
  by its own tree parser: `../ryml-fails.json` lists them with the reason, and the runner counts
  them apart.
