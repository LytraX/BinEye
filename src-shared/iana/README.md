# IANA registries

## Character Sets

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

## Special-Purpose Addresses

`iana-ipv4-special-registry-1.csv` and `iana-ipv6-special-registry-1.csv` are the two registries of
addresses that aren't somebody's place on the internet, byte for byte as IANA serves them:

- sources: <https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry-1.csv>
  and <https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry-1.csv>
- the registries' last updates: 2026-12-08 (IPv4) and 2025-10-09 (IPv6)
- fetched: 2027-01-01
- SHA-256: `eb6a86019369dfaa928ce6122a9ffa64a60478654ea3122efd146892695d955b` (IPv4) and
  `bf56772aef97fbf9b4a27c98b8511f2bb1ba96da4b9ccc12ab203a2496faba66` (IPv6)

The app asks before it sends a request to one of them: `src-bin/requests/NetworkPlace.cpp` has their
blocks, and the test `requests-tests` checks that every block of the two files is there.

## Licence

IANA's licensing terms (<https://www.iana.org/help/licensing-terms>) place the protocol parameter
registries, these among them, under the Creative Commons CC0 1.0 Universal public domain
dedication (<https://creativecommons.org/publicdomain/zero/1.0/>).
