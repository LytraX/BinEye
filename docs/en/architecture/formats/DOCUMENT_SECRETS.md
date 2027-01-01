# Secrets in a document

`secrets`, at the top of [BitsMixer's manifest](../bitsmixer/DOCUMENT.md#the-manifest): the values that the user keeps in
the document, encrypted with a password that isn't kept anywhere. The same object can stand in another kind of document. A
[Secret](../bitsmixer/DOCUMENT.md#the-manifest) names the value it wants; this object has the values by those names.

The names are readable by anyone who has the document, and so are the settings of the password's key. The
values aren't. They are encrypted together, and their length is told only to the next 256 bytes.

```json
"secrets": {
  "version": 1,
  "key": {
    "derivation": "argon2id",
    "memory": 65536,
    "passes": 3,
    "lanes": 4,
    "salt": "c2l4dGVlbiBieXRlcyAuLg==",
    "check": "Zt36pWT5rPWslxEwDDms3A=="
  },
  "names": ["API_KEY", "_other2"],
  "nonce": "bm9uY2UgZm9yIDEy",
  "values": "jJ5lrO//dK2l4Zm4nJYKdM23T7kz2m7I…"
}
```

| Field | Holds |
| --- | --- |
| `version` | 1. One with a higher version is left as it is: "written by a newer BinEye" |
| `key` | how the key is made from the password, and `check`, which tells a wrong one: below |
| `names` | the secrets it keeps, each by a Secret's rule for names (a letter or `_`, then letters, digits and `_`, at most 64), none twice. BinEye writes them sorted |
| `nonce` | 12 random bytes, new each time the values are encrypted |
| `values` | the encrypted values, then the tag of 16 bytes |

Bytes are in Base64 with its padding, written in the only way that its rules give for them. The order of the members
and the spaces between them mean nothing, so a program that writes the manifest again keeps the object by keeping
its members.

## The key

1. Argon2id (RFC 9106, version 1.3) of the password, its UTF-8 bytes as typed, gives 32 bytes: `memory` in KiB, `passes`, `lanes` and
   `salt`. BinEye writes 65536, 3, 4 and 16 random bytes, new with each password. It reads at most 1048576 (1 GiB), 16
   and 16, at least 8 KiB for each lane, and a salt of 8 to 64 bytes: a document with more is damaged, so that opening one can't take the
   computer's memory.
2. HKDF-SHA-256 (RFC 5869) of those bytes, with the same salt, gives two keys of 32 bytes: the one of the values
   with the info `BinEye document secrets: values`, and another one with `BinEye document secrets: check`, whose first 16 bytes are
   `check`.

A password whose check is another one is wrong. The check says nothing about the values' key, and trying a password
on it takes the same Argon2id as on the values. When the check is right and the values still don't open, the object is damaged. A
changed salt, setting or check can't be told from a wrong password.

## The values

AES-256-GCM (FIPS 197, SP 800-38D) with the values' key and the nonce.

- **The associated data** is the object without `values`, written by RFC 8785 (the JSON Canonicalization Scheme): no
  spaces, each object's members sorted by the UTF-16 units of their names, numbers as ECMAScript writes them. Members that a
  version doesn't know are in it like the others. With a changed name, setting or unknown member the values don't open.
- **The text inside** is JSON in UTF-8: `{ "<name>": { "value": "…" }, … }`, with spaces behind it up to a multiple of 256
  bytes. A name without its value, or with an empty one, makes the object damaged. A value whose name isn't in `names` is
  dropped the next time.
- **All values together have at most 256 KiB** in UTF-8, for the writer; a reader takes more. The manifest is written again a
  moment after each change of the document, which takes 5 ms without them, 18 ms with 256 KiB and 213 ms with 4 MiB (the
  desktop app on Windows).

## Reading and writing

- **What a version doesn't know is kept:** a member of the object, of `key` while the password stays, and of a value, also when its
  secret gets another name. So the password is needed to encrypt again, though the page has the values.
- **What can't be read stays:** a newer or a damaged object is written back as it is, until the user takes it out.
- **An older BinEye** (4.4.0 and before) keeps the object like any field it doesn't know, through Save and Save As, on
  the desktop and on the web, and through an agent's edit. Its Secrets ask for their values.
- **No value, password or key** is in a log, an error or the spill file. Which commands do this, and how long the key stays
  in memory: [The secrets in a document](../bitsmixer/HOST.md#the-secrets-in-a-document).

The engine makes and opens the object (`src-shared/cpp/bitsmixer/session/document_secrets.cpp`, with
`src-shared/cpp/bineye/secrets/`); the page keeps it as it came
(`src-shared/typescript/tools/bitsmixer/document-secrets.ts`). `scripts/bitsmixer/document-secrets-oracle.mjs` is a second
implementation of this page, with Node's own AES, Argon2 and HKDF. It makes the engine's test file
(`src-shared/cpp/bitsmixer/tests/document-secrets-vectors.json`), and reads any manifest with `--read <file>` and a password.
