# The W3C XML Conformance Test Suite's cases for XML 1.0

Parse XML's suite (task 125), as data: the engine's runner reads it
(`src-shared/cpp/bitsmixer/tests/suite_tests.cpp`); no code of the suite is used.

- **From:** https://www.w3.org/XML/Test/, the release of 2013-09-23 (`xmlts20130923.tar.gz`,
  641,522 bytes, sha256 `9b61db9f5dbffa545f4b8d78422167083a8568c59bd1129f94138f936cf6fc1f`),
  6.4 MB unpacked.
- **Downloaded:** 2026-11-22.
- **Licence:** the W3C 3-clause BSD licence for test suites (`LICENSE.md`, which says why), and
  the contributors' notices in the catalogs.
- **What's here:** only the cases that run, byte for byte (each input and its canonical output
  under `out/`), and `cases.json`: every TEST of the catalogs with TYPE valid or not-wf, its id,
  file and output, and for each one skipped, why. Made by `scripts/bitsmixer/xml-suite.py
  --select` (Python's standard library), which documents the choice: XML 1.0 fifth edition and
  Namespaces 1.0, non-validating.
- **Skipped** (811): XML 1.1 and Namespaces 1.1 (256); a rule of an earlier edition (309);
  external entities or the external DTD, never read (193); a valid case that references an entity
  its DTD declares (36: BitsMixer expands no DTD entity); a valid case that isn't
  namespace-well-formed (7); a valid case whose output is the second canonical form, with the
  DTD's notations (9); UTF-8 bytes that declare another encoding (1: read as UTF-8 by design).
- **The expected results:** a valid case's record, written in James Clark's canonical form, must
  equal its output file; a not-well-formed case must be refused. `xml-suite.py --report` checks
  the runner's report lines again from Python's expat.
