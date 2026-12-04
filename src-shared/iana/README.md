# IANA Character Sets registry

`character-sets-1.csv` is IANA's Character Sets registry as a CSV, byte for byte as IANA serves it:

- source: <https://www.iana.org/assignments/character-sets/character-sets-1.csv>
- the registry's last update: 2026-10-13
- fetched: 2026-12-04
- SHA-256: `1de1a2784005b4a44707191422aa2a9903b5953bb20814a17bbe4f3d58f83fa8`

`scripts/bitsmixer/charset-names.py` makes the charset name table in
`src-shared/cpp/bineye/text/charset_names.cpp` from it: the names, preferred MIME names and aliases
of the charsets the engine has, beside the WHATWG Encoding Standard's labels. It first checks the
CSV's SHA-256 against the one above; then `--check` (the default) checks that the table is what it
makes, and `--write` writes it.

## Licence

IANA's licensing terms (<https://www.iana.org/help/licensing-terms>) place the protocol parameter
registries, this one among them, under the Creative Commons CC0 1.0 Universal public domain
dedication (<https://creativecommons.org/publicdomain/zero/1.0/>).
