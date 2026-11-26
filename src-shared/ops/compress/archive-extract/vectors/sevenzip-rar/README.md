# 7z and RAR archives (task 147)

- `7z-*.7z`, `7z-volume.7z.001`, `7z-volume.7z.002`: made by 7-Zip 24.09 on Windows from
  `scripts/bitsmixer/archive-7z-rar-oracle.py`'s own sources (`--make`); its listings and
  extractions are in `scripts/bitsmixer/archive-tools/7z-rar.json`.
- `test_*.rar.uu`: libarchive 3.8.9's own test archives (`libarchive/test/`), uuencoded as
  libarchive ships them, under its license (`LICENSE`, BSD-2-Clause). The runner decodes them
  (`"uudecode": true`).

List archive's and Archive format's vectors name these files from here (`../../archive-extract/…`).
