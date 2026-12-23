# Composer Nodes

Status: Approved (2026-10-28). Both composers built

Composers are the selectors' counterparts: a selector splits one value into parts, a composer joins
parts into one value. There are two, each the reverse of a selector:

| Kind | Reverses | Stored as |
| --- | --- | --- |
| `composer.integer-words` | Integer Words Selector | `type: "composer"`, `composerType: "integer-words"` |
| `composer.color-rgba` | Color RGBA Selector | `type: "composer"`, `composerType: "color-rgba"` |

Composers are their own node type, not converter subtypes: see [Converter](CONVERTER.md) for the
one-in, one-out nodes, and [Node Kinds](../NODE_KINDS.md) for kinds.

## Common to all composers

- **Inputs:** several receivers on the left edge, one per part. No input is required on its own;
  the composer has a value when at least one input is connected.
- **Output:** one transmitter, `output`, on the right edge at mid-height.
- **Values:** part `i` is placed at bits `i × w` to `i × w + w − 1` of the output (`w` the part's
  width): the first input is the **least significant** part, as the selectors number their parts.
  - An **unconnected** input is 0.
  - An input that is connected but has **no value** (its source is in a loop, is of an unknown
    kind, or is a red selector output) gives the composer no value: a composed value with a part
    missing would look valid and be wrong.
  - An input **wider** than its part is invalid: its dot and edge are red, and the composer has no
    value. It stays connected; a narrower source restores it (the selectors' "keep connected, mark
    red" rule). The width that counts is the value's `bits`, not the number it holds: an 8-bit
    part refuses a 16-bit value of `0x12`.
  - An input **narrower** than its part is zero-extended (no bits are lost).
  - With no input connected the composer has no value.
  - The result is **unsigned**, like the operations' results: the composer has no sign of its own.
    A Number monitor shows it signed or not by its own toggle, and a `>>` fed by a composer shifts
    in zeros (only a Number source is signed).
- **Validity:** only the offending input is red (`invalidPorts`), as on the Color RGBA selector;
  the output is not red, it just carries no value, so its monitors show "No input value".
- **More menu:** Copy ID, Documentation, Remove, like the selectors and mappers. The composed value is read with a monitor.
- **Color:** the `composer` token's, as BitsMixer's Format nodes ([Colours](../NODE_KINDS.md#colours)).
- **Created from:** the operations sidebar's Composers group (after Selectors; Integer Words first,
  then Color RGBA), a click or the button dropped on the canvas.
- **Component:** `ComposerNode` (`features/calculator/nodes/composer/`) for both kinds.

---

## Integer Words Composer (`composer.integer-words`)

Status: built.

Joins equal-width words into one integer: two 32-bit words into a 64-bit value, four bytes into a
32-bit value. Shifting each word into place and ORing them gives the same value, with more nodes.

- **Data:**

  | Field | Type | Values | Default |
  | --- | --- | --- | --- |
  | `wordBits` | number | 8, 16, 32, 64, 128, 256, 512 | 32 |
  | `wordCount` | number | 2, 4, 8 | 2 |

  `wordBits × wordCount` is at most 1024 (the widest Number). A new node is written with both
  fields (2 × 32 bits). A stored node without one of them reads it as its default (any default
  fits any stored value of the other field); it is written back without it until the user changes
  the setting, as an operation's `inputCount`. A value outside the list, or a product over 1024,
  is an invalid field and fails the document.
- **Inputs:** `wordCount` receivers, `input-0` to `input-<wordCount − 1>`, `input-<i>` being word
  `i` from the least significant end. They are spread evenly down the left edge, `input-0` at the
  top (the selectors' order: least significant first). The body is at least `20 × (wordCount + 1)`
  px tall, so the dots are at least 20 px apart (8 inputs: 180 px).
  - The ids don't encode the word size, so changing `wordBits` keeps every edge (inputs that are
    now too wide turn red). Lowering `wordCount` removes the edges of the inputs that go
    (`removePorts`, like an operation's input count); raising it adds unconnected inputs.
  - **Labels:** the word's bits in the output, low–high: `0–31` and `32–63` for 2 × 32.
  - **Tooltips:** the Integer Words Selector's word names (`integerWordsPortDescription`, with the
    output width as the input width): `Lo (bits 0–31)` and `Hi (bits 32–63)` for 2 words,
    `Byte 3 (bits 16–23)` for 8-bit words, otherwise `Word 2 (bits 16–31)`.
- **Output:** `output`, `wordBits × wordCount` bits.
- **Value:**

  ```text
  output = Σ (input_i & mask(wordBits)) << (i × wordBits),   i = 0 … wordCount − 1
  bits   = wordBits × wordCount
  ```

  2 × 32 with `input-0 = 0x9ABCDEF0`, `input-1 = 0x12345678` gives `0x123456789ABCDEF0`, 64 bits.
  4 × 16 with `input-2` unconnected: `0xABCD000012345678`. A 2 × 16 composer fed two 8-bit values
  `0x12`, `0x34` gives `0x00340012`, 32 bits.
- **UI:** two selects (the app's Joy `Select`, small), the word count and the word size, and the
  output width they give. An option whose product would be over 1024 is disabled (512 bits with 4
  words; 8 words with 256 or 512 bits), so a choice never changes the other setting. The node is
  300 px wide: the left padding (76 px) holds the input labels, up to `960–1023`.
  - The selects' lists open in a portal, but React bubbles their events to the node and the canvas,
    so the list stops its mouse downs: outside any node, the canvas takes one for the start of a pan
    (or of a selection box) and blurs the select, which closed the list before the option was picked.

  ```text
  ┌─ Integer Words Composer ───────────── ✕ ┐
  ● 0–31                                     │
  │   [ 2 ▾ ] words × [ 32 bits ▾ ]          ●
  │   = 64 bits                              │
  ● 32–63                                    │
  └──────────────────────────────────────────┘
  ```

  **Empty state:** with no input connected, "No input connected" in the selectors' empty-state style
  under the selects. A connected input without a value, or a red one, shows no text: the red dot
  (or the empty source) says why.
- **Edit:** `setComposerWords(sheet, nodeId, { wordBits?, wordCount? })` (pure, in
  `tools/words/edit/calculator-sheet.ts`) sets either field or both, refuses a product over 1024 (the
  same sheet back) and removes the edges of inputs at or past the new count. Only a setting whose
  value changes is written: a node stored without a field keeps it absent until that setting
  changes, and choosing a field's default value on such a node is no change. The document store
  action is `setComposerWords(sheetId, nodeId, change)`; the calculator store's
  `updateComposerWords(nodeId, change)` forwards it for the shown sheet.

## Color RGBA Composer (`composer.color-rgba`)

Status: built.

Builds a 32-bit color from four 8-bit channels. Unlike the Color32 mapper, which edits a Number
through its channels (mapper connections, no output), the composer takes any values (operation
results, selector outputs) and sends the color on.

- **Data:** none (no fields besides `composerType`).
- **Inputs:** `input-r`, `input-g`, `input-b`, `input-a` (the Color32 mapper's ids), labelled `R`,
  `G`, `B`, `A`, top to bottom, each anchored to its channel row. Each takes an 8-bit value; a wider
  one is red.
- **Output:** `output`, 32 bits.
- **Value:** the channel order of the Color RGBA selector, the Color32 mapper and the Color monitor
  (R is the low byte):

  ```text
  output = R | G << 8 | B << 16 | A << 24,   bits = 32
  ```

  R `0x78`, G `0x56`, B `0x34`, A `0x12` give `0x12345678`, which the Color monitor shows as
  `#78563412`. An unconnected channel is 0, alpha included (as on the Color32 mapper).
- **UI:** the Color RGBA selector's body mirrored: the four read-only channel rows
  (`ColorRGBASelector`, 8-bit unsigned decimals tinted by channel) showing the composed color, the
  dots on the left.

  ```text
  ┌─ Color RGBA Composer ──── ✕ ┐
  ● R  [ 120 ]                  │
  ● G  [  86 ]                  ●
  ● B  [  52 ]                  │
  ● A  [  18 ]                  │
  └─────────────────────────────┘
  ```

  **Empty state:** the rows show 0 and "No input connected" shows under them when no channel is
  connected.

## Export

Phase C reworks export; until then a composer exports its frame, title and labelled dots, with an
empty body (as the Bit Range selector), the dots spaced evenly over an estimated body (Integer
Words: 300 px wide, a body of 110 px or the inputs' least height if taller). What Phase C needs to
draw:

- Integer Words Composer: the line `2 words × 32 bits = 64 bits`.
- Color RGBA Composer: the four channel rows with their values, as the Color RGBA selector.

## Code

`composer-integer-words/` and `composer-color-rgba/`, in `tools/words/node-types/` (`model.ts`) and in
`node-types/` (`definition.ts`). The integer one's `words.ts` has its settings with their defaults
(`composerWords`), the limit check (`isComposerWordsValid`), the output width, the input ids
(`composerWordsInputs`), the ports (`composerWordsPorts`) and the body's least height; its value is
`composeParts` over those inputs. The component is in `nodes/composer/` (`ComposerNode`, with the
Integer Words selects in `integer-words-composer-controls.tsx`), the edit in
`tools/words/edit/calculator-sheet.ts` (`setComposerWords`).

The value rule both composers share ("Values" above) is one helper, `composeParts(inputs, ports,
partBits)` in `tools/words/node-types/composer-parts.ts`, with `composerInvalidInputs` (the red inputs) and
`COMPOSER_OUTPUT_PORT`. The Color RGBA Composer is `composeParts` over `input-r` … `input-a` with
8-bit parts; its rows are the Color RGBA selector's widget (`ColorRGBASelector`, `dotsSide="left"`).
The stored form's limits are in the format (`COMPOSER_WORD_BITS`, `COMPOSER_WORD_COUNTS`,
`COMPOSER_MAX_BITS` in `format/words/schema.ts`).
