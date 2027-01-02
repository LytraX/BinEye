# Secrets on this device

`secrets.json`, beside [the storage file](../HOST.md#the-storage-file) of the desktop app: the secrets that the
user keeps on this device, for all documents. The desktop app writes it and `bineye-cli` only reads it; VS Code's extension uses
[VS Code's own store](../bitsmixer/VSCODE.md#secrets). What it's used for, and who is asked for
the key: [Secrets on this device](../bitsmixer/HOST.md#secrets-on-this-device).

The names are readable by anyone who has the file, and so are the times of the last change and the way the
key is kept. The values aren't. They are encrypted together, so the file tells the length of all of them and of no one.

## The file

JSON in UTF-8:

```json
{
  "version": 1,
  "id": "00112233445566778899aabbccddeeff",
  "key": {
    "by": "password",
    "derivation": "argon2id",
    "memory": 65536,
    "passes": 3,
    "lanes": 4,
    "salt": "c2FsdCBvZiBlaWdodGVlbiBi"
  },
  "secrets": [
    { "id": "a0000000000000000000000000000001", "name": "API_KEY", "changed": 1798740000000 }
  ],
  "nonce": "bm9uY2UgZm9yIDEy",
  "values": "4HHDCtKQL4evkSpb…"
}
```

| Field | Holds |
| --- | --- |
| `version` | 1. A file with a higher one is left alone: "written by a newer BinEye" |
| `id` | 32 hexadecimal digits, lower case. The key's too: it's new each time the key is |
| `key` | how the key is kept, below |
| `secrets` | for each: its own `id` (as the file's), its `name` (a Secret's rule: a letter or `_`, then letters, digits and `_`, at most 64), and `changed`, when its value was last set, in milliseconds since 1970. No two have the same name or id |
| `nonce` | 12 random bytes, new at each write |
| `values` | the encrypted values, then the tag of 16 bytes. **It's the last member** |

Bytes are in Base64 with its padding, written in the only way that its rules give for them.

Members that a version doesn't know are kept: in the file, in each of `secrets`, and in each value. Those of
`key` aren't, as another key replaces it whole.

### The values

AES-256-GCM (FIPS 197, SP 800-38D) with the file's key and its nonce.

- **The associated data** is the file's own text, from its first byte to the quote that opens the text of
  `values`, that quote included. With a changed name, id or setting, or only another space between two members, the file
  doesn't open any more.
  `values` has to be the last member for that, and a file with something after it is damaged.
- **The text inside** is JSON: `{ "<id>": { "value": "…" }, … }`, by the ids of `secrets`. A value has 1 byte to 1 MiB
  in UTF-8. A secret without one makes the file damaged; a value without its secret is dropped at the next write.

### The key

32 bytes. The file says by whom it's kept:

**`"by": "password"`:** nobody keeps it. It's made from the master password (its UTF-8 bytes as typed) with Argon2id
(RFC 9106, version 1.3): `memory` in KiB, `passes`, `lanes`, and a `salt` of 16 random bytes. BinEye writes 65536, 3 and 4. It
reads at most 1048576 (1 GiB), 16 and 16, and a salt of 8 to 64 bytes: a file with more is damaged, so that a changed file
can't take the computer's memory.

**`"by": "system"`:** the computer's system keeps it for the user. `system` says which:

| `system` | Where the key is |
| --- | --- |
| `dpapi` (Windows) | in the file, as `blob`: the key encrypted by `CryptProtectData` for the Windows user |
| `keychain` (macOS) | a generic password in the login keychain: service `BinEye secrets`, account the file's `id`, the key in Base64. `/usr/bin/security` writes and reads it |
| `secret-service` (Linux) | an item in the default collection of the Secret Service, labelled `BinEye secrets`, with the attributes `application` = `io.lytrax.bineye` and `file` = the file's `id` |
| `portal` (Linux, snap and Flatpak) | nowhere. The Secret portal gives the app the same bytes each time, and the key is HKDF-SHA-256 (RFC 5869) of them, with the file's `id` as the salt and `BinEye secrets` as the info |

A file made under one system opens under no other: BinEye says that its key is elsewhere, and never tries another one.

## Reading and writing

- **What can't be read stays.** A file that is damaged, or whose key is lost, is written by nothing: *Start with an empty
  one* renames it to `secrets.old.<milliseconds since 1970>.json`, and the new file comes with the first secret.
- **A changed file and a wrong password look the same:** the tag says no, and nothing in the file says which it was. One whose system's
  key doesn't open it is "the key is lost".
- **Written whole**, by the user alone: a temporary file (`AtomicFile`) with the user's rights only (0600 on Linux
  and macOS) that takes the file's place, under the lock `secrets.lock`, as several windows may write.
- **Larger than 64 MiB** it isn't read.

`src-bin/secrets/SecretsFile.*` reads and writes the text, `SystemKey*` keeps the key, `DeviceSecrets.*` does the rest. The
test files in `src-bin/secrets/tests/files/` are made by `scripts/bitsmixer/device-secrets-oracle.mjs`, a second
implementation of this page with Node's own AES, Argon2 and HKDF. It also reads any `secrets.json` with `--read <file>` and a
password or a key.
