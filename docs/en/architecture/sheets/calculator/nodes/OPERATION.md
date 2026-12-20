# Operation Nodes

Status: Approved (the user, 2026-11-03). Implemented in 4.1.0: tasks 72-76, PRs #39-#43, and the docs
in task 77. See [Implementation](#implementation).

Changed after approval (the user, 2026-11-03): the arithmetic headers carry upper-case mnemonics
(`ADD`, `SUB`, `MUL`, `DIV`, `MOD`, `NEG`, `ABS`, `MIN`, `MAX`) instead of symbols (F6); the flag
options sit under the value, one row per option, and each flag port is anchored to its row - the
row's right-aligned text is the port's label (`Carry (CY)`) and the dot carries no mark of its own
(F7); `add`, `sub`, `mul`, `div`, `negate` and `absolute` **grow** to the smallest width that holds
the exact result by default, with a per-node "Wrap at input width" switch and a `wrap?` stored
field, and the flag rows and ports exist only in Wrap mode (F8). See "Width", "Flags", "The node
body", "i18n" and "Format".

Changed after approval (the user, 2026-11-04): `sub`, `div` and `mod` label their ports by role
(`VALUE` / `MINUS`, `DIVIDEND` / `DIVISOR`), because crossed wires on two look-alike `A` / `B` dots
went unnoticed; `div` shows its remainder under the quotient (a `REMAINDER` row), because integer
division otherwise hides what it drops (`2 / 84` reads `0`, remainder `2`). Floating-point
operations are a separate family after 4.1. See "Ports" and "Arithmetic".

Changed after approval (the user, 2026-11-04): the bits headers carry upper-case mnemonics like the
arithmetic ones (F6) - `ROL`, `ROR`, `POPCNT`, `CLZ`, `CTZ`, `MSB`, `PARITY`, `BIT` instead of the
lower-case symbols (`rol`, `pop`, `lz`, ...); the shifts keep `<<` `>>` `>>>`, and menu entries keep
"label + name" (`ROL  Rotate left`). See "Bits", "The palette" and "i18n".

Changed after approval (the user, 2026-11-04): the compare, width and sign headers carry upper-case
mnemonics too - `EQ`, `NE`, `LT`, `LE` instead of `=`, `!=`, `<`, `<=`, and `SEXT`, `ZEXT`,
`TRUNC`, `RESIZE` instead of `sext`, `zext`, `trunc`, `rsz` (`SIGNED` and `UNSIGNED` were already
mnemonics); menu entries keep "label + name" (`LT  Less than`). See "Ports", "Compare", "Width and
sign", "The palette" and "i18n".

An operation takes one or more values and sends one value of the same kind of data, calculated: bits
combined, numbers added, a value shifted, a comparison made. Operations are the calculator's
arithmetic layer. Every one of them is the same node kind, `operation`; the operation itself is the
node's data, so one kind holds all of them.

| | 2.0 | 4.1 (this spec) |
| --- | --- | --- |
| Operations | 7 | 34 (7 kept, 27 new) |
| Result sign | always unsigned | signed or unsigned, see [Signedness](#signedness) |
| 1-bit values | none | flags, comparisons, `bit-test`, `parity` |
| Flags (carry, borrow, overflow) | none | opt-in extra output ports |
| Shift and rotate amounts | only from the B port | a stored amount on the node, the port (labelled `SHIFT`, `ROTATE`, `BIT`) kept as the override |
| Width changes | none | sign-extend, zero-extend, truncate, resize |
| The palette | 7 operation buttons on bar 1 | five group menus, see [The palette](#5-the-palette) |
| A Boolean to switch on | none | the [Switch node](#10-the-switch-node), the LED monitor's input |

The two columns are two releases. 2.0 is the one that shipped, as 2.0.0; 4.1 is the next, the number the
app uses now that its versions continue the lineage of BinEye 1 (VB, 1999) and BinEye 2 (C++, 2007). The
document format is `DOCUMENT_V2` in both columns: that is the file's own version and it does not move with
the app's, which is why everything below keeps the format as it is.

The gates this phase also wants (NAND, NOR, XNOR, buffer, their drawings, and the built-in
composites) are **spec 2** in the plan, not this one. This spec leaves them the rules they need and
one warning, at the end of [Logic](#logic).

| Kind | Stored as | 4.1 |
| --- | --- | --- |
| `operation` (all operations) | `type: "operation"`, `operation: "<id>"` | in |
| `switch` | `type: "switch"`, `on: boolean` | new, see [The Switch node](#10-the-switch-node) |

New operations are new values of the stored `operation` field. A build that does not know a value
shows the node as unknown and keeps it whole, so no new operation can corrupt a file. See
[Format](#9-format).

---

## 1. What 2.0 does today

`operationModel` (`tools/words/node-types/operation/model.ts`) computes the seven stored
operations:

| Stored id | Label | Inputs | Result |
| --- | --- | --- | --- |
| `bitwise-and` | `AND` | 2 to 6 (`inputCount`) | the operands' bits AND-ed, at the widest operand's width |
| `bitwise-or` | `OR` | 2 to 6 | the same, OR-ed |
| `bitwise-xor` | `XOR` | 2 to 6 | the same, XOR-ed |
| `bitwise-not` | `NOT` | 1 | the bits inverted, at A's width |
| `shift-left` | `<<` | A, B | A shifted left by B, logical, at A's width |
| `shift-right` | `>>` | A, B | A shifted right by B; arithmetic only when A comes straight from a signed Number node |
| `shift-right-unsigned` | `>>>` | A, B | A shifted right by B, logical |

Rules that 4.1 keeps unchanged:

- **Width comes from the inputs**, never from the node. `OperationNodeV2Schema` stores no width.
- **Logic takes the widest operand's width.** AND, OR and XOR widen to the widest operand that has a
  value.
- **A logic gate ignores unconnected inputs.** AND, OR and XOR compute over the connected operands
  and need at least two of them; two connected inputs out of four are enough.
- **A required input with no value gives no value.** The body shows `?`. Only the offending dot
  turns red when a port is invalid; the output simply carries nothing.
- **Results are masked to the result width.** Nothing wider than the operands is stored.
- **Shift amounts are clamped before the shift.** `shiftValue` (`tools/words/node-types/operation/model.ts`)
  treats an amount at or above the width as "shift everything out" (`model.ts:83-85`), so no BigInt
  wider than the value is ever built. Every new operation that takes an amount guards the amount the
  same way, each against its own range; see [Amounts](#amounts).
- **`>>` reads the sign from the source node.** `isNumberNodeSigned(inputs.source('input-a'), ...)`
  is true only when A is fed directly by a signed Number node, so `>>` behaves as a logical shift
  for a value that comes from another operation. [Signedness](#signedness) replaces this.

---

## 2. Two decisions to make first

Both decisions are about the value a calculation produces, not about the operation list. Everything
else in this spec follows from them. Both were accepted as recommended on 2026-11-03 (report questions 1
and 2), and [The Switch node](#10-the-switch-node) came with them: it is how a 1-bit value reaches a sheet
without a format change. The comparison of options stays below because it is the reason for the decision.

### 1-bit values

The plan puts this choice in front of the spec directly: flags "are 1-bit values, while the graph's
smallest width today is 8. The spec must choose: allow a 1-bit width, or define a flag as an 8-bit
0/1."

**Decided: allow a 1-bit width,** in the value type only.

| | 1-bit width (decided) | flags and comparisons are 8-bit 0/1 |
| --- | --- | --- |
| what a flag holds | 1 bit | 8 bits whose value is 0 or 1 |
| an LED monitor reading it | "is this bit set" | "is this byte nonzero", a rule the monitor has to add |
| spec 2's gates on single bits | ordinary inputs | every gate needs a 0/1 convention, and a gate fed a 24 could mean anything |
| a 1-bit Number node | still not offered | not offered either |
| format | untouched | untouched |
| cost | one constant in the value type, plus the consumer tests below | no type change |

The 8-bit option is not wrong, it is only a debt moved: the same question arrives at the LED monitor
and again at spec 2's "1-bit view (gates on single bits)". Choosing 1 bit now answers it once.

A value's width is a `BitIntResolution` (`src-shared/typescript/domain/blocks.ts`:
`[8, 16, 32, 64, 128, 256, 512, 1024]`). Adding `1` to it makes `bits: 1` a legal value inside the
app. That is enough for the operations, and it is not a format change.

The width a *file* may store is a separate list, `ResolutionSchema` in
`src-shared/typescript/format/words/schema.ts`. Two lists is deliberate and 4.1 keeps it that way.

**Decided (report questions 1 and 2, 2026-11-03):** add `1` to `BitIntResolution` and
`BitIntResolutions`, and leave `ResolutionSchema` alone.

| List | Where | Who reads it | With `1` added |
| --- | --- | --- | --- |
| `BitIntResolution`, `BitIntResolutions` | `blocks.ts` | the value type everywhere: `ComputedValue`, ports, the compact number view (167 references) | 1-bit values exist |
| `BitIntAvailableResolutions` | `blocks.ts` | the Bits sheet toolbar's width picker | untouched, so no new width appears in any picker |
| `ResolutionSchema` | `format/words/schema.ts` | `intResolution` in a saved file | untouched, so no file can hold 1 bit |
| `BitIntResolutionSchema` | `blocks.ts` | nothing: v2 has its own `ResolutionSchema`, and only the frozen v1 copy still mentions the name | adding `1` changes nothing; leave it, or drop the list as dead |

| | Add `1` to `ResolutionSchema` too | Value lists only (decided) |
| --- | --- | --- |
| 1-bit values exist | yes | yes, as operation results |
| A Number node can be typed 1 bit | yes | no |
| A 1-bit file opens in a 2.0 build | **no**: `ResolutionSchema` refuses it and the whole document fails as `notToolDocument` | yes: nothing new is ever stored |
| Cost | one constant, and the format promise breaks | one constant, plus the consumer tests below |

**What a 1-bit value costs, consumer by consumer.** Every place a value's width is read was checked,
so that the size of this is a table rather than a worry:

| Consumer | With `bits: 1` | Result |
| --- | --- | --- |
| `compactNumberText`, `compactNumberLabels` (`src-shared/typescript/utils/compact-number.ts`) | masks with `(1n << 1n) - 1n`, prints the value, labels it `1 BIT` | works, no guard |
| `printToBase`, `integerSignAdjust` (`src-shared/typescript/utils/integer/convert.ts`) | the sign bit is `1n << 0n` | works: signed 1 bit reads `0` and `-1` |
| the Number monitor's float rows: `compactNumberText`'s float branch (`utils.ts:224-226`) → `printToFloat` (`src-shared/typescript/utils/float/convert.ts:5-10`) | `FloatFormats` holds 8, 16, 32, 64, 128 and 256 (`src-shared/typescript/utils/float/types.ts:32-103`); an unknown width returns `NaN` and never throws | shows `NaN`, exactly as the 512 and 1024 rows already do |
| the Bits monitor (`tools/words/node-types/monitor-bits/model.ts`) | `1 bits: 1` | works |
| Bit Range Selector (`selector-bit-range/ranges.ts:59-68`) | outputs `bitRangeResolution(length)`, which starts at 8 and doubles; only bit 0 of the input is a valid range | takes bit 0, hands out 8 bits, never emits 1 |
| Integer Words Selector (`selector-integer-words/model.ts:34-49`) | every word starts past the end of a 1-bit input, so `extractWord` returns `null`; the same line already writes `bits >= 8 ? bits : 8` for a 4-bit word | no outputs, no wrong value |
| Endianness converter (`tools/words/node-types/converter-endianness/model.ts`) | `input.bits % 8 !== 0` returns `null` | refuses, visibly |
| Color32 mapper, Color RGBA selector and composer (`mapper-color32/model.ts`, `selector-color-rgba/model.ts`, `composer-color-rgba/model.ts`) | they declare 8 or 32 on their ports, and a pair of declared widths must match (`tools/words/edit/connection-helpers.ts`) | refuses |
| `pickResolution`, both copies (`src-shared/typescript/utils/compact-number.ts`, `src-shared/typescript/tools/words/bitint.ts:65-73`) | both floor at 8 | a value that passes through one comes back 8 bits with its pattern unchanged |
| `BitInt`'s byte and word helpers (`src-shared/typescript/tools/words/bitint.ts:160-264`, `503-593`) | throw when an index is past the word | not on a calculator path: a `ComputedValue` is a plain `{ value, bits }` and never becomes a `BitInt` |
| the export | draws the text the node already shows | follows the node |

Nothing throws and nothing shows a wrong number: a consumer either prints a 1-bit value, refuses it, or
widens it to 8. So the work in T1 is smaller than "display guards": register `1` in the two value
lists, add `signed` to `ComputedValue` and to `sameValue`, and write one test per row above so the
table stays true. `BitIntResolution` is named in 167 places, which is a count of mentions rather than a
proof; the four places that pick a width from a value all floor at 8, so adding `1` cannot make them
compute the wrong thing, and T1's `tsc` run settles the rest on the first commit.

Where 1-bit values come from in 4.1: `equals`, `not-equals`, `less-than`, `less-or-equal`,
`bit-test`, `parity`, and the flag ports. Feeding one back in needs a width that holds it, which every
operation does: a 1-bit value AND an 8-bit value takes 8 bits.

### Signedness

Roadmap decision (2.0): "Results are unsigned." This spec changes that decision, which is why it is
its own section.

Today a result is a pattern plus a width. `-1` at 8 bits and `255` at 8 bits are the same value and
display the same way, as `255`. That is wrong for arithmetic: `5 - 8` should read `-3`, and a signed
value that passes through an operation loses its sign on the way.

Three ways to carry the sign:

| | A. operation variants (`sub`, `sub-signed`, ...) | B. a `signed` setting on each node | C. sign on the computed value |
| --- | --- | --- | --- |
| New stored fields | new `operation` values only | a new field on existing nodes | none |
| A 2.0 build opens a 4.1 file | yes, new ops read as unknown nodes | yes, the field is dropped | yes |
| Same file, same value in both builds | yes | **no**: a `signed: true` on `shift-right` is dropped, and the older build computes a different number | mostly, see `>>` below |
| Operations to add | doubles for every signed op | none | none |
| Mixed operands | the user picks | per node, ambiguous | a rule is needed |

**Decided: C (report question 4, 2026-11-03).** `ComputedValue` gains `signed: boolean`. Nothing is
stored in the file, so the format does not change at all. The sign then follows one rule:

> An operation's result is signed when any **data** operand is signed. Amount and target-width ports
> never make a result signed.

with these operations fixing their own sign instead:

| Operation | Result sign | Why |
| --- | --- | --- |
| `zero-extend` | unsigned | the high bits are zero by definition |
| `sign-extend` | signed | the high bits are copies of the sign bit |
| `as-signed` | signed | it exists to change the sign and nothing else |
| `as-unsigned` | unsigned | the same, the other way |
| logic, counting, compare, `bit-test`, `rotate-*`, `shift-right-unsigned` | unsigned | they describe bits, not numbers |

Note what the rule does **not** decide: how an operand is widened. Widening always uses the operand's
own sign, whatever the result's sign turns out to be, so the number an operation computes is fixed by
its inputs. The result's sign is the label that travels on, and it changes what a later node does with
that value.

**What "any" costs, with numbers.** Take an 8-bit `add` of unsigned `200` and signed `0`. The pattern
is `0xC8` and 200 is the right sum, but under "any" the result is labelled signed, so the body reads
**-56**, and a `resize` to 16 bits sign-extends it to `0xFFC8`, still -56. The "A only" rule reads
200 here, and loses the sign in the other direction: a signed `0` minus an unsigned `1` is `0xFF`,
which "A only" labels unsigned and shows as **255** where the user meant -1. "All operands signed"
fails the most common graph of all, a signed value meeting a plain constant: `signed 0 - unsigned 1`
again reads 255.

The three rules are one column apart in a table, so the choice is which surprise is worse. "Any"
pays for it with a result that looks negative when it may not be, which is visible and is one
`as-unsigned` away. "A only" and "all" pay for it with a large positive number that looks correct and
is not, which nothing points at. **Decided: keep "any" (report question 5, 2026-11-03).**

A logic gate is unsigned even when both operands are signed. `0xFF AND 0xFF` at 8 bits reads `255`,
not `-1`. A user who wants the signed reading puts an `as-signed` after it. That keeps bit
operations about patterns, which is what they are for.

`ComputedValue.signed` is not stored on edges or on nodes, so `sameValue`
(`tools/words/node-values.ts`), which compares `value` and `bits`, needs to compare `signed` too.
Without that, a node that flips only its sign (an `as-signed` on a value that was already signed)
does not re-render.

**Number nodes are the only sources of a sign.** A Number's `compute` reads it from its sign map
(`isTopSigned`, `tools/words/node-types/number/model.ts`), the check 2.0's `isNumberNodeSigned` made, and every
other node's result sign comes from the rule above instead of from a lookup. (`isNumberNodeSigned`
lost its last caller in task 75 and was removed in task 77.)

### Where a 2.0 file changes

Giving the sign a way to travel changes some existing graphs, because 2.0 decides `>>` by looking at
what node feeds it: arithmetic only when A comes straight from a signed Number node, logical
otherwise. There are two paths where the **number** changes and one where only the **text** changes.
Each is checked by hand at 8 bits.

| Graph | 2.0 | 4.1 | Changes |
| --- | --- | --- | --- |
| signed Number `-128` (`0x80`) → `>>` by 1 → `>>` by 1 | `0xC0` then `0x60` | `0xC0` then `0xE0` | **number**: 96 becomes -32 |
| signed Number `-64` (`0xC0`) → `<<` by 1 → `>>` by 1 | `0x80` then `0x40` | `0x80` then `0xC0` | **number**: 64 becomes -64 |
| signed Number `-64` (`0xC0`) → `<<` by 1 | `0x80`, shown as `128` | `0x80`, shown as `-128` | text only, the bits are the same |
| signed Number `-128` (`0x80`) → `>>` by 1 | `0xC0`, shown as `192` | `0xC0`, shown as `-64` | text only, the bits are the same |

The pattern behind all four: 2.0 knows the sign only one hop from the Number node, so the second
operation in a chain loses it and fills zeros. 4.1 keeps it, so a chain of shifts behaves like one
sign-extended shift. A `<<` shows a different number only when it pushes a 1 into the top bit; a `<<`
that leaves the top bit clear is the same in both builds, which is why the `(x << n) >> n` idiom
usually still reads the same.

**What does not change.** AND, OR, XOR and NOT keep their values and their text: they are forced
unsigned, and they keep 2.0's zero widening, so `0xff AND 0x0100` at mixed widths is `0` in both
builds (had logic taken sign widening, that AND would have become `0x0100`). `>>>` is logical in both
builds and its result is unsigned, so a `>>>` anywhere in a chain makes the two builds agree from
there on. New operations have no 2.0 file to disagree about.

A 2.0 build cannot recompute 4.1's result for the two rows that change, and nothing in the file says
which build wrote it. That is the whole cost of option C here, and the report asks whether to take it.

---

## 3. Rules that apply to every operation

### Ports

| Port id | Kind | Label | Used by |
| --- | --- | --- | --- |
| `input-a` | receiver | `A`, or `VALUE` on the six amount operations and `sub`, `DIVIDEND` on `div` and `mod` | every operation |
| `input-b` | receiver | `B`, or `SHIFT`, `ROTATE`, `BIT` on the amount operations, `MINUS` on `sub`, `DIVISOR` on `div` and `mod` | every operation with a second value |
| `input-c` ... `input-f` | receiver | `C` ... `F` | the six input gates |
| `output` | transmitter | none | every operation |
| `carry` | transmitter | none - its option row reads `Carry (CY)` | the operations that raise it, in Wrap mode |
| `borrow` | transmitter | none - its row reads `Borrow (BW)` | `sub`, in Wrap mode |
| `overflow` | transmitter | none - its row reads `Overflow (OV)` | the operations that raise it, in Wrap mode |

**Port ids never change.** A port that exists in 2.0 keeps its id, its position on the edge and its
kind, so a graph drawn in 2.0 is wired the same way in 4.1 and an edge cannot be broken by a rename.
`input-a` and `input-b` are the ids of today's two receivers and they stay.

**The label rule, in one line: a word where the second port is an amount or where the order of two
values matters, letters where it does not.**

| The operation | `input-a` | `input-b` |
| --- | --- | --- |
| `<<`, `>>`, `>>>` | `VALUE` | `SHIFT` |
| `ROL`, `ROR` | `VALUE` | `ROTATE` |
| `bit-test` | `VALUE` | `BIT` |
| `sub` | `VALUE` | `MINUS` |
| `div`, `mod` | `DIVIDEND` | `DIVISOR` |
| AND, OR, XOR, `add`, `mul`, `min`, `max`, `EQ`, `NE`, `LT`, `LE` | `A` | `B` |
| `NOT`, `negate`, `absolute`, `POPCNT`, `CLZ`, `CTZ`, `MSB`, `PARITY`, `SEXT`, `ZEXT`, `TRUNC`, `RESIZE`, `SIGNED`, `UNSIGNED` | `A` | there is no second input |

`B` on a shift is not a second value, it is a count, and `VALUE` / `SHIFT` says so on the node rather
than only in the tooltip. `sub`, `div` and `mod` take two values whose **order** decides the answer,
so their ports say which is which: `VALUE` / `MINUS` reads top to bottom as "value minus", and
`DIVIDEND` (about 62 px) fits the 68 px the word labels already claim. Everything else is symmetric
(or, for the comparisons, reads as `A < B`), and there letters are the honest mark.

**A flag never reads like an input.** `sub` has a `borrow` dot and gates have an input `C`; `add`
has a `carry` dot and an input `B`. The flag marks are `CY`, `BW` and `OV`, and their ids stay
`carry`, `borrow` and `overflow`. The dot itself draws no mark: since the 2026-11-03 change (F7)
the option row under the value is the port's label - the translated word plus the untranslated
mark, `Carry (CY)` - so the mark appears once, and only the tooltip stays on the dot.

Flag ports exist only when the user asks for them **and** the node wraps, see [Flags](#flags).

### Tooltips, per operation

The tooltip is the translatable half of a port (`description`, a `PortDescription`), so it can say
what the port means for this operation. These are the English strings; the labels are in
[Ports](#ports) and do not change with the locale.

| Operation | `input-a` | `input-b` | `output` | Flags |
| --- | --- | --- | --- | --- |
| AND, OR, XOR | Value | Value | Result | |
| NOT | Value | | Result | |
| `add` | First value | Second value | Sum | `Carry out`, `Result does not fit` |
| `sub` | Value to subtract from | Value to subtract | Difference | `Borrow out`, `Result does not fit` |
| `mul` | First value | Second value | Low half of the product | `Carry out`, `Result does not fit` |
| `div` | Dividend | Divisor | Quotient, a whole number: the fraction is dropped (see the remainder) | `Result does not fit` |
| `mod` | Dividend | Divisor | Remainder | |
| `negate`, `absolute` | Value | | Result | `Result does not fit` |
| `min`, `max` | First value | Second value | The smaller, the larger | |
| `<<`, `>>`, `>>>` | Value to shift | Bits to shift by | Result | `Last bit shifted out` |
| `ROL`, `ROR` | Value to rotate | Bits to rotate by | Result | `Bit that wrapped around` |
| counting, `parity` | Value | | Count | |
| `bit-test` | Value | Bit to read, 0 is the lowest | That bit, 0 or 1 | |
| `EQ`, `NE`, `LT`, `LE` | Left value | Right value | 1 or 0 | |
| `SEXT`, `ZEXT`, `TRUNC`, `RESIZE` | Value to resize | | Result at the target width | |
| `SIGNED`, `UNSIGNED` | Value | | The same bits, the other reading | |

Every string above is a key under `tools.words.nodes.operationPort`, listed in [i18n](#8-i18n).

### Labels are not translated

`ConnectionPointDefinition.label` is a plain string (`src-shared/typescript/domain/ports.ts`), passed to
`BaseNode`, on to `ConnectionDot` and to its pointer-down handler, and drawn as it arrives
(`ui/connection-dot.tsx`). Its `description` is the part that carries a translation key.

Translating labels was looked at and is not worth it here:

- it would need `ConnectionPointDefinition`, `ConnectionDotProps`, `BaseNode`, `ConnectionDot` and the
  drag handler to carry a key and a locale rather than a string, for every node kind that labels a
  port, which is the operation node, both selectors, both composers and the Color32 mapper;
- the drawing reserves room by character count (`nodes/selector/selector-node.tsx:30-34, 120-123`), so a
  German or Russian label needs a measured width, not a count;
- the labels that exist today (`C32`, `R`, `G`, `B`, `A`, `8..15`) are symbols and ranges, and a
  translated symbol stops being one.

The new words follow the same rule: `VALUE`, `SHIFT`, `ROTATE` and `BIT` stay English in every locale,
exactly as `A`, `B`, `C32`, `R`, `G` and the Selector's `8..15` do today. They are marks beside a dot, not
prose, and the prose is the tooltip.

### The labels fit

A label is drawn **inside** the node, beside its dot: `ConnectionDot` puts it `radius + 8` px from the
dot's centre, `left:` on a left-edge port and `right:` on a right-edge one
(`ui/connection-dot.tsx:42, 80-106`), and `.label` is `position: absolute` with `white-space: nowrap`
(`ui/connection-dot.module.scss`), so it is never clipped. Measured in the app's own font (Inter at
12px/600, Chrome Beta, real layout boxes), every label this spec uses:

| Label | Measured | The room the app reserves for it |
| --- | --- | --- |
| `B`, `A` | 7.9, 8.3 px | 40 px |
| `CY`, `OV` | 16.9, 17.1 px | 40 px |
| `BIT`, `BW` | 18.8, 19.7 px | 40 px |
| `SHIFT` | 34.7 px | 58 px |
| `VALUE` | 38.7 px | 58 px |
| `ROTATE` | 45.5 px | 65 px |

The last column is the app's own arithmetic, `17 + 7 * characters + 6` with a floor of 40
(`nodes/selector/selector-node.tsx:30-34, 120-123`) - the allowance the Selector already gives `8..15` -
and it is roomier than the measurement, so a label that fits the Selector's rule fits this node too.

Only the amount operations carry words, and only on the **left** edge: `VALUE` above `SHIFT`, `ROTATE` or
`BIT`, one per dot. The worst case is `ROTATE`, 45.5 px starting about 18 px in from the edge, so the two
word labels claim the first **68 px** of the node and the body keeps that column clear: the result display
begins to its right, leaving about 290 px of a 360 px node for the number, which is what 2.0 gives it now.
The sketches in [The node body](#6-the-node-body) draw it that way, and the column, the three new controls
and the value text in the widest case are what T3 measures in the browser.

### Width

The result width is the width of the **widest data operand** - except on the six operations that
can overflow it, which grow first, see **Grow and Wrap** below. Amount ports do not
count.

| Operation group | Result width |
| --- | --- |
| logic, `mod` | widest data operand |
| `min`, `max` | widest data operand, or the next width that holds the value with the result's sign |
| `add`, `sub`, `mul`, `div`, `negate`, `absolute` | Grow: the smallest width that holds the exact result; Wrap: widest data operand (`negate`, `absolute`: A) |
| shifts, rotate | A |
| counting (`popcount`, `leading-zeros`, `trailing-zeros`, `highest-bit`) | A |
| `parity`, `bit-test` | 1 |
| `equals`, `not-equals`, `less-than`, `less-or-equal` | 1 |
| `sign-extend`, `zero-extend`, `truncate`, `resize` | the node's `targetBits` |
| `as-signed`, `as-unsigned` | A |

Narrower operands are widened to the result width before the operation, and **which widening is used
depends on the family**, because 2.0 already does it two different ways:

| Family | Widening of a narrower operand |
| --- | --- |
| arithmetic, `min`, `max` | by the operand's own sign: a signed one by its sign bit, an unsigned one by zeros |
| logic (AND, OR, XOR, NOT) | **by zeros, as today** |
| shifts, rotate, counting, compare | only A, or A and an amount, so there is nothing to widen |

Logic keeps zero widening on purpose. It is what `computeOperation` does now, so keeping it means no
existing AND, OR or XOR changes value; and gates describe bit patterns, where a signed `-1` widened
to 16 bits and AND-ed with `0x0100` is a different question than asking which bits both patterns
have in common. `0xff AND 0x0100` is `0` at any width, in both builds. Arithmetic cannot keep it:
`-1 + 1` at mixed widths is only `-1` widened by its sign.

To see the difference: `-1` at 8 bits, plus `0x0100` at 16 bits. Arithmetic widens the signed operand
to `0xffff` and the answer is `0x00ff`; zero widening would give `0x0100`. Compare (`<`, `=`) needs no
widening at all, because it compares the value each operand stands for, see [Compare](#compare).

Counting results keep A's width, so a `popcount` on a 1024-bit value is a 1024-bit value holding a
number from 0 to 1024.

**Grow and Wrap.** Changed after approval (the user, 2026-11-03, F8). Typed Numbers shrink to
their smallest width, so a fixed result width throws answers away: `20 × 64` at 8 bits is `0` and
`200 + 100` is `44`. The six operations whose exact result can exceed the widest operand's range -
`add`, `sub`, `mul`, `div`, `negate`, `absolute` - choose their width first:

- **Grow (the default).** The node shows the exact result.
  - its width is the smallest width in `8, 16, 32, ..., 1024` that is at least the widest
    operand's width and holds the exact result;
  - it is labelled signed when any operand is signed **or** the exact result is negative (so
    `5 - 8` on two unsigned Numbers reads `-3`, still at 8 bits);
  - beyond 1024 bits it wraps at 1024 and `overflow` is what tells you;
  - `20 × 64` is `1280` at 16 bits, `200 + 100` is `300` at 16 bits, `-128 / -1` is `128` at
    16 bits.
- **Wrap.** The node stores `wrap: true` - the body's "Wrap at input width" switch, see [The
  node body](#6-the-node-body) - and keeps the rule above: compute at the widest data operand's
  width (`negate`, `absolute`: A), with the same sign rule as now, and `overflow` says when the
  exact result is not the stored one.
- `mod` never exceeds the widest operand, so there is nothing to grow into and it carries no switch.
- `min` and `max` give one of their operands, and it can still need more room: the result is signed
  when either operand is, and an unsigned `255` chosen over a signed byte doesn't fit 8 signed bits.
  It is then `255` at 16 bits, as the sum of the two would be. At 1024 bits, where nothing is wider,
  the value stays and the result is unsigned. They carry no switch.

Grow mode has no flag ports: see [Flags](#flags).

### Amounts

`shift-left`, `shift-right`, `shift-right-unsigned`, `rotate-left`, `rotate-right` and `bit-test`
take an amount. Two ways to give one, both of which work:

1. **The amount control** on the node body. Stored as `amount`.
2. **The amount port**, stored as `input-b` and labelled `SHIFT`, `ROTATE` or `BIT`
   ([Ports](#ports)). A connected value always wins over the control, so a graph wired in 2.0 keeps
   working exactly as it does now. The control stays visible while that port is connected, disabled, so
   the node still tells you what it would shift by if you unplugged it. See [The node
   body](#6-the-node-body).

**One range per operation.** The control offers exactly the amounts that mean something, and it is
the same range the operation clamps to:

| Operation | Amount the control offers | Amount used |
| --- | --- | --- |
| `shift-left`, `shift-right`, `shift-right-unsigned` | `0 .. width` | `min(amount, width)` |
| `rotate-left`, `rotate-right` | `0 .. width - 1` | `amount mod width` |
| `bit-test` | `0 .. width - 1` | the amount itself; past the width there is no bit to read, so the node is invalid |

A shift's top amount is the width, not `width - 1`: shifting an 8-bit value by 8 is a defined answer -
zero, or all ones for `>>` when A is negative - and 2.0's `shiftValue` already treats an amount at or
above the width that way (`model.ts:83-85`). A rotate by the width would be a rotate by 0, and a bit
test at the width is out of range, so both stop one earlier.

**With no value on A there is no width to count to**, and the control does not simply hide: it offers
`0 .. 1024`, the widest amount any width could ever use, greyed past what the width will allow once a
value arrives. Hiding the control would mean a freshly dropped shift shows nothing to set, and
re-appearing and re-clamping a control as values change is harder to read than one that is always
there.

An amount is always read as a **non-negative** integer: from the control, or as the unsigned value of the
amount port's pattern at its own width. `0xFF` at 8 bits is an amount of 255, never of -1.

The clamp is not decoration. An unguarded `1n << (2n ** 40n)` throws `RangeError: Maximum BigInt size
exceeded`, which kills the value pass for the whole sheet. Every amount path clamps first, the same way
`shiftValue` does today, and **the control shows the amount that was used, not the one it was given**:

| Where the amount came from | At 8 bits the control shows | Tooltip |
| --- | --- | --- |
| the amount port, holding 200 | `8`, greyed, because the port decides | `Clamped from 200` |
| the control, and a file stored `amount: 500` | `8`, editable | `Clamped from 500` |
| the control, a normal amount | the amount | none |

The stored `amount` is never rewritten by a clamp. See [The node body](#6-the-node-body).

**A reader never defaults a missing amount.** `amount` is present or it is not; "not" means "no amount",
which means the amount port decides, and an unconnected amount port means no value. `create()` writes
`amount: 1` for the shifts and rotates so that a new shift is a shift and not a no-op, and `amount: 0` for
`bit-test` so it reads the lowest bit.

### Flags

`carry`, `borrow` and `overflow` are extra transmitter ports, off unless the node stores them:

```
flags?: string[]   // any of "carry", "borrow", "overflow"
```

The body lists the flags its operation can raise as option rows under the value, with a checkbox
each. The rows show only while the node wraps (`wrap: true`, see [Width](#width)) - since
2026-11-03 (F8), because only wrapping can raise a flag; in Grow mode they could only fire at the
1024-bit cap. Turning Wrap off removes the stored flags and their edges. A flag that is off is
not a port at all: no dot on the edge, nothing to wire, no cost.

| | This design | Ports always present | No flags at all |
| --- | --- | --- | --- |
| Node clutter | only what the user asked for | three dots on every add | nothing |
| A 2.0 build opens the file | drops `flags`; the dots disappear and anything wired to them has no value, while the wire itself survives the save, see [What 2.0 does with a port that is not there](#what-20-does-with-a-port-that-is-not-there) | n/a | n/a |
| Can a value go wrong silently | no: a missing value is visible | no | n/a |
| Cost | one stored field, one toggle row | wider default nodes | users cannot use a carry out |

A flag is a 1-bit unsigned value. Its dot carries no mark: it rides its option row on the right
edge (F7), and the row's text - the translated word and the untranslated mark, `Carry (CY)` - is
the port's label, see [Ports](#ports).

| Operation | `carry` | `borrow` | `overflow` |
| --- | --- | --- | --- |
| `add` | yes | | yes |
| `sub` | | yes | yes |
| `mul` | yes | | yes |
| `div` | | | yes |
| `negate`, `absolute` | | | yes |
| `shift-left`, `shift-right`, `shift-right-unsigned` | yes | | |
| `rotate-left`, `rotate-right` | yes | | |
| everything else | | | |

Definitions, in the order they are written in the code:

- `carry` (add): the sum needed one bit more than the width holds.
- `borrow` (sub): the unsigned subtraction needed to borrow.
- `carry` (shift): the last bit pushed out of the value. Zero when the amount is 0 or past the
  width. For a rotate it is the bit that wrapped around to the other end.
- `carry` (mul): the high half of the product is not all zeros.
- `overflow`: **the exact result is not the stored result.** The exact value is a BigInt already, so
  this costs one comparison. It is the whole definition; there is no second rule for signs.

The sign-bit rule that hardware uses (same input signs, different output sign, for add; different
input signs for sub) agrees with this definition for every pair of operands except zero, where the
sign-bit rule depends on whether `0` counts as positive. At 1 bit the sign-bit rule is wrong
outright: the signed 1-bit range is `-1` and `0`, so `0 - 1 = -1` overflows under a rule that treats
`0` as positive. The exact-result rule is right at every width, is one line, and is what the tests
assert.

### Invalid and empty

| Situation | What happens |
| --- | --- |
| A required input is unconnected | no result, body `?`, dot not red (2.0 rule) |
| An input value arrives with a width the operation cannot use | the dot is red, no result |
| `div` or `mod` with zero at B | **invalid**: B's dot is red, no result |
| `bit-test` with an amount at or above the width | **invalid**: the control shows the limit, and the `BIT` dot is red when the port decides the amount |
| `highest-bit` of zero | **invalid**: A's dot is red, no result, tooltip `No bit is set` |
| `targetBits` missing | no result and no red dot: the target-width control shows the field unset, and nothing is guessed |
| `targetBits` stored but not a stored width (e.g. `12`) | the document is refused, as for any invalid field (`ResolutionSchema`, like `intResolution`) |
| An operation with a stored id the build does not know | the node is unknown (D7), kept whole, wired but computing nothing |

Two rules decide every case:

- A node is **invalid** when the operation has no answer at all. Division by zero is one.
- A node whose answer does not fit is **valid**. In Grow mode (the default, F8) the node widens
  until the exact answer fits: `-128 / -1` at 8 bits is `128` at 16 bits, and nothing is raised.
  In Wrap mode the answer wraps to the width and raises `overflow` when it has that flag: the same
  `-128 / -1` is `-128` with `overflow` set, not an error. A 2.0 build computes the same `-128`
  and simply has no flag to raise.

`div` by zero is a rule 2.0 never needed, since it has no division, so nothing changes underneath
it. The alternative, returning a wrapped `0`, gives a confident wrong answer that a monitor then
shows as a real number.

### Where the work goes

`computeOperation` becomes a table of small pure functions, one per operation, in
`tools/words/node-types/operation/operations.ts`, exported for tests (today it is private to `model.ts`). The
shared parts are one function each: `widthOf`, `widen`, `amountFor`, `flagsFor`. Every new function
takes `{ a, b, ... }` as `{ pattern, bits, signed }` and returns one of those. No new node kind, no
new file layout.

---

## 4. The operations

Priority column: **plan** names the operation in the plan's list for this spec, **recommended** is
this spec's addition.

### Logic

The four gates 2.0 has are unchanged by this spec: data ports only, unsigned, widest operand's width,
unconnected inputs ignored.

| Id | Label | Ports | Formula |
| --- | --- | --- | --- |
| `bitwise-and` | `AND` | A, B, C..F, out | A & B & C... |
| `bitwise-or` | `OR` | A, B, C..F, out | A \| B \| C... |
| `bitwise-xor` | `XOR` | A, B, C..F, out | A ^ B ^ C... |
| `bitwise-not` | `NOT` | A, out | `~A` masked to A's width |

NAND, NOR, XNOR and buffer, the gate drawings and the composites are
[spec 2's](GATES.md), "The new gates" and "Built-in composites". Two things this spec
settles for them, so that spec 2 does not have to reopen them:

- Gates are **unsigned** even when their operands are signed (see
  [Signedness](#signedness)), so spec 2 inherits that and needs no sign rule of its own.
- **Warning for spec 2's "invert this input" idea.** A stored per-input invert flag on a gate 2.0
  already knows is dropped when a 2.0 build reads the file, and a NAND then computes as an AND: the
  same file, a different number, nothing on screen. A new stored id per inverted gate is opaque to
  2.0 and therefore safe. Whatever spec 2 picks, this is the trade-off to pick against.

### Arithmetic

All of them are signed when either operand is signed. `add`, `sub`, `mul`, `div`, `negate` and
`absolute` choose their width by [Grow and Wrap](#width) - Grow by default, Wrap on the node's
switch -, `mod` takes the widest operand's width, and `min` and `max` too unless the value needs more.
The labels are upper-case
mnemonics like `AND` / `OR` / `XOR` (F6), so the header tells them apart; the palette entry pairs
each with its name (`ADD Add`).

| Id | Label | Ports | Result | Width | Priority |
| --- | --- | --- | --- | --- | --- |
| `add` | `ADD` | A, B, out, flags | A + B | grow; widest with Wrap | plan |
| `sub` | `SUB` | A, B, out, flags | A - B | grow; widest with Wrap | plan |
| `mul` | `MUL` | A, B, out, flags | A × B (Wrap: low half) | grow; widest with Wrap | plan |
| `div` | `DIV` | A, B, out, flags | A ÷ B, truncated toward zero | grow; widest with Wrap | plan |
| `mod` | `MOD` | A, B, out | remainder, sign follows A | widest | plan |
| `negate` | `NEG` | A, out, flags | `-A` | grow; A with Wrap | plan |
| `absolute` | `ABS` | A, out, flags | `\|A\|` | grow; A with Wrap | plan |
| `min` | `MIN` | A, B, out | the smaller operand | widest, or what holds it | plan |
| `max` | `MAX` | A, B, out | the larger operand | widest, or what holds it | plan |

`mod` is Euclidean-free and follows the dividend, the way BigInt and C both do: `-7 % 2` is `-1`.
That falls out of `q = trunc(A / B); r = A - q * B`, which is how both are computed here.

`min` and `max` need no signed variants because the operands' own signs decide the comparison, which
is what the sign rule buys. The plan names both, next to the comparisons.

**Division.** DIV is integer division, as `int / int` is in C. Zero at B is invalid. Truncation is
toward zero, so `-7 / 2` is `-3` and the remainder is `-1`. The body shows the remainder under the
quotient, as a `REMAINDER` row in the Number Monitor's row style (`NodeKindModel.detail`, not a
port), so `2 / 84` reads `0` with `2` beside the word `REMAINDER` and nothing the division dropped
is hidden. The quotient's tooltip says the fraction is dropped. Fractions need floats, which are a
separate family of operations after 4.1, not a mode of DIV. In Wrap mode, most-negative divided by `-1` cannot fit: the result is the wrapped value
and `overflow` is set, at every width including 1. In Grow mode the quotient is the exact one, so
`-128 / -1` at 8 bits is `128` at 16.

**Multiplication.** In Wrap mode the result is the low `width` bits of the exact product, which is
at most twice the width: a 1024-bit `mul` builds a 2048-bit BigInt and throws the top half away.
That is the largest intermediate in the whole spec and it is not a problem. `overflow` is set when
the exact product does not equal the sign-extended low half, so `-2 × -2` at 2 bits overflows and
`-1 × -1` does not. In Grow mode the node shows the exact product, so `20 × 64` at 8 bits reads
`1280` at 16.

**Negate and absolute.** In Wrap mode most-negative negated or made absolute stays most-negative
and raises `overflow`. At 1 bit, `-(-1) = 1` does not fit the range, so `negate` of `1` is `1` with
`overflow` set. That is the rule working, not an edge case to special-case. In Grow mode the node
widens instead: `negate` of `-128` at 8 signed is `128` at 16, and raises nothing.

### Bits

| Id | Label | Ports | Result | Width | Sign | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| `shift-left` | `<<` | VALUE, SHIFT, out, CY | A shifted left | A | follows A | 2.0 |
| `shift-right` | `>>` | VALUE, SHIFT, out, CY | A shifted right, filling with A's sign bit when A is signed, with zeros otherwise | A | follows A | 2.0, changed |
| `shift-right-unsigned` | `>>>` | VALUE, SHIFT, out, CY | A shifted right, filling with zeros | A | unsigned | 2.0 |
| `rotate-left` | `ROL` | VALUE, ROTATE, out, CY | A rotated left | A | unsigned | plan |
| `rotate-right` | `ROR` | VALUE, ROTATE, out, CY | A rotated right | A | unsigned | plan |
| `popcount` | `POPCNT` | A, out | number of set bits | A | unsigned | plan |
| `leading-zeros` | `CLZ` | A, out | zeros above the top set bit | A | unsigned | plan |
| `trailing-zeros` | `CTZ` | A, out | zeros below the bottom set bit | A | unsigned | plan |
| `highest-bit` | `MSB` | A, out | index of the top set bit, bottom bit is 0 | A | unsigned | plan |
| `parity` | `PARITY` | A, out | popcount mod 2 | **1** | unsigned | plan |
| `bit-test` | `BIT` | VALUE, BIT, out | the bit at the amount, bottom bit is 0 | **1** | unsigned | recommended |

The three word labels on these six rows are the amount port `input-b`, decided in [Ports](#ports); the
ids are unchanged. Each of the six also has the amount **control** of [Amounts](#amounts), and a control
is not a port, so it is not in the column above. The other columns call the first operand `A` in prose on
every row of this spec: there `A` is the operand, not a label, and on these six rows its dot says `VALUE`.

Rotate keeps the pattern and is unsigned: a rotate is a permutation of bits and carries no arithmetic
meaning. A rotate carries no sign across it on purpose; put `as-signed` after it if you want the
signed reading.

`bit-test` gives 1-bit values from an existing graph, which is the practical way to drive a Boolean
wire.

`leading-zeros` and `trailing-zeros` of zero are the **width**, not an error and not zero. That is
what makes them usable without a compare-first dance, and it matches the way the x86 instructions
pair a zero count with a flag. `parity` of zero is `0`.

`highest-bit` of zero has **no answer**: the A dot is red and there is no result. The other three
counting operations have a total domain because their answer for zero fits in the width (`CLZ` is `w`,
`CTZ` is `w`, `POPCNT` is `0`); `MSB` would need `-1`. If a graph needs the total form, `CLZ` and
`highest-bit` trade as `MSB = width - 1 - CLZ`.

`>>` is the only 2.0 operation whose formula changes here; see
[the `>>` case](#where-a-20-file-changes).

### Compare

**All four compare values, not patterns.** Each operand stands for exactly one integer: a signed
operand stands for its two's-complement value, an unsigned one for its unsigned value. The operation
compares those two integers and sends 1 or 0 as a 1-bit unsigned result. Nothing is widened, so no
comparison ever builds a number bigger than its operands.

| Id | Label | Ports | Result | Priority |
| --- | --- | --- | --- | --- |
| `equals` | `EQ` | A, B, out | 1 when the two values are equal | plan |
| `not-equals` | `NE` | A, B, out | 1 when they differ | plan |
| `less-than` | `LT` | A, B, out | 1 when A is below B | plan |
| `less-or-equal` | `LE` | A, B, out | 1 when A is not above B | plan |

`min` and `max` follow the same rule, which is the only way they can work at all: `min` of an unsigned
`200` and a signed `0xFF` is **-1**, because the two operands stand for 200 and -1. A pattern
comparison would answer 200, and the answer would depend on which side each operand happened to be
wired to.

**Comparing patterns would contradict `<`.** `equals` on patterns and `less-than` on values is not a
comparison, it is two: an 8-bit pair where A is signed `0xFF` (-1) and B is unsigned `1` would report
`A < B` true and, at the same time, an earlier graph could report A equal to B by wiring the same two
patterns into an `=`. So one of `<`, `=`, `>` has to be wrong. Values fix it:

```
A signed 0xFF at 8 bits stands for -1      B unsigned 0x01 at 8 bits stands for 1
A < B  is 1     A = B is 0     B < A is 0        exactly one is true
```

The property the tests assert, over every combination of the two operands' widths and both readings of
each: **exactly one of `A < B`, `A = B`, `B < A` is 1**, and `<= ` is `or` of the first two.

The plan asks for these "signed and unsigned variants". Under this model a variant is not needed: two
signed operands compare signed, two unsigned ones compare unsigned, and a mixed pair compares the two
values each side actually stands for. `greater-than` and `greater-or-equal` are left out and swapping A
and B gives them; both halves of that are decided (report question 17, answered 2026-11-03).

These four are what the LED monitor reads.

### Width and sign

These change the width or the reading, and nothing else. They are the only operations with a setting
of their own: a **target width**, chosen on the node body from the widths a value can have. Stored as
`targetBits`.

| Id | Label | Ports | Result | Result width | Sign | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| `sign-extend` | `SEXT` | A, out | the bits, extended by copies of the sign bit | `targetBits` | signed | plan |
| `zero-extend` | `ZEXT` | A, out | the bits, extended by zeros | `targetBits` | unsigned | plan |
| `truncate` | `TRUNC` | A, out | the low `targetBits` bits | `targetBits` | follows A | plan |
| `resize` | `RESIZE` | A, out | grow by the value's own sign, shrink to the low bits | `targetBits` | follows A | recommended |
| `as-signed` | `SIGNED` | A, out | the same bits, read signed | A | signed | recommended |
| `as-unsigned` | `UNSIGNED` | A, out | the same bits, read unsigned | A | unsigned | recommended |

- **`targetBits` is 8 to 1024**, the widths a value can be saved at, validated with `ResolutionSchema`
  (`src-shared/typescript/format/words/schema.ts`). The control offers exactly that list, with A's own
  width marked.
- **There is no 1-bit target**, so `truncate` cannot make a Boolean. 1 is in the value type, not in
  the stored list, and a node's stored field is checked against the stored list; letting it hold 1
  would make a file a 2.0 build cannot open. The two operations that produce a 1-bit value, `bit-test`
  and `parity`, do it without a stored width at all, which is the way to get one bit. (The codebase
  already keeps 1 and 4 out of stored widths the same way: `bitRangeResolution` starts at 8 and
  doubles, and `extractWord` writes `bits >= 8 ? bits : 8` for a 4-bit word.)
- **A missing `targetBits` gives no value**, never a default (an invalid one refuses the document,
  as every invalid field does). There is nothing safe to fall
  back on: 8 turns `resize` of a 32-bit value into a silent truncate to a byte, 1024 turns it into a
  silent extend, and A's own width turns all four operations into a no-op that still changes the sign
  (`SEXT` of `0x80` at 8 bits is -128, `ZEXT` of the same is 128). `create()` writes a starting value
  so that a freshly dropped node is set: **16** for `sign-extend`, `zero-extend` and `resize`, the
  first width above a byte, and **8** for `truncate`, since a dropped truncate almost always wants a
  byte.
- A target wider than A extends, a target narrower than A truncates, an equal target passes the bits
  through. `resize` picks by the value's sign, so it is the one operation that round-trips a signed
  number through a wider width and back.
- Only growing keeps the value. With a target below A's width all four keep the low `targetBits` bits
  and agree bit for bit, so `SEXT` at a smaller target is `TRUNC`: checked at widths 1, 2, 3, 8,
  16, 64 and 1024 against every target.
- `as-signed` and `as-unsigned` change nothing but the sign, and are the reason no other operation
  needs a signed variant. `as-signed` on a value that is already signed is legal, and is exactly where
  `sameValue` must compare the sign.
- `sign-extend` and `zero-extend` are also the plan's answer to "mixed input widths: zero-extend or
  sign-extend". The widening inside every other operation follows the same rule, using the operand's
  own sign; these four make it visible and explicit.
- These operations are where the plan's deferred Resize converter goes: it is a width change on a
  value, which is what an operation is, and it needs no new node kind.

---

## 5. The palette

**Now:** the operations are groups of the operations sidebar, Logic, Math, Bits, Compare, Width and
[Float](FLOAT_OPERATION.md#5-the-palette), with the entries and the order below; an entry is clicked,
or dragged to its place ([Palette](../NODE_KINDS.md#palette-palette)). How an entry looks is in
[Gates](GATES.md#the-sidebar). The search also finds an operation by its operator in C-like languages
and by common mnemonics (`+`, `>>>`, `sar`). The toolbar's menus, which the rest of this section
decides and measures, are gone.

Bar 1 of the toolbar holds the operations. Seven operations are seven buttons today; 34 cannot be.

The toolbar builds one row per bar (`calculator-sheet-toolbar.tsx`, `paletteButtonBars()` at
`node-types/palette.ts:95-119`), and a group with a `menu` becomes a single button that opens it.

```
today, bar 0:  [ Number ][ Number Link ] ( Mapper v )( Selector v )( Composer v )( Converter v )( Monitor v )
today, bar 1:  [AND][OR][XOR][NOT][<<][>>][>>>]
```

**Decided (2026-11-03, report question 16): five menu buttons on bar 1 in place of the seven, and no
operation keeps a direct button.** They behave exactly like the five bar 0 group buttons do today.

```
proposed, bar 1:   ( Logic v )( Math v )( Bits v )( Compare v )( Width v )
                   five menus where seven buttons are today, and no direct operation button

  ( Logic ) opens, 4   ( Compare ) opens, 4   ( Width ) opens, 6
  +==============================+   +==============================+   +==============================+
  | AND      And                 |   | EQ       Equals              |   | SEXT     Sign extend         |
  | OR       Or                  |   | NE       Not equals          |   | ZEXT     Zero extend         |
  | XOR      Xor                 |   | LT       Less than           |   | TRUNC    Truncate            |
  | NOT      Not                 |   | LE       At most             |   | RESIZE   Resize  new         |
  +==============================+   +==============================+   | SIGNED   Read signed  new    |
                                                                        | UNSIGNED Read unsigned  new  |
                                                                        +==============================+
  the four gates 2.0 has;             no greater-than: swap A and B,      the target width is set on the
  NAND, NOR, XNOR and buffer          see [Compare](#compare)             node, not in the menu
  are spec 2

  ( Math ) opens, 9   ( Bits ) opens, 11
  +==============================+   +==============================+
  | ADD      Add                 |   | <<       Shift left          |
  | SUB      Subtract            |   | >>       Shift right         |
  | MUL      Multiply            |   | >>>      Shift right, zeros  |
  | DIV      Divide              |   | ROL      Rotate left  new    |
  | MOD      Remainder           |   | ROR      Rotate right  new   |
  | NEG      Negate              |   | POPCNT   Pop count  new      |
  | ABS      Absolute            |   | CLZ      Leading zeros  new  |
  | MIN      Minimum             |   | CTZ      Trailing zeros  new |
  | MAX      Maximum             |   | MSB      Highest bit  new    |
  +==============================+   | PARITY   Parity  new         |
                                     | BIT      Bit test  new       |
                                     +==============================+
  the plan's nine, each a new         the three shifts 2.0 has, then
  stored id: 2.0 keeps it whole       eight new; amounts on the node
```

`operation` becomes five `PaletteGroup`s (`operation-logic`, `operation-math`, `operation-bits`,
`operation-compare`, `operation-width`), each with a menu label, all on bar 1, in the order above. The
kind stays one kind, and spec 2 adds the gates to `operation-logic` without adding a button
([Gates, Gate Icons and Composites](GATES.md), "Menus and toolbar"). The counts,
from `node-types/palette.ts:54-77`: bar 0 is 2 direct buttons (`number`, and Number Link from the same
group) plus the 5 group menus, and gains the [Switch](#10-the-switch-node) as its third direct button;
bar 1 is 7 direct operation buttons, because the `operation` group has no `menu`, and becomes 5 menu
buttons.

Losing those seven buttons is the one thing a 2.0 user will notice: `AND` is a click further away. The
alternative, buttons for the popular operations and menus for the rest, is the shape that makes two kinds
of toolbar button do two different things, and it is what the answer to question 16 rules out.

### What a button does, and what an entry does

| The user | What happens | Where that is today |
| --- | --- | --- |
| clicks a group button | its menu opens under the button | `calculator-sheet-toolbar.tsx:128-133` → `showPaletteMenu(button.id, e.currentTarget)` |
| clicks a menu entry | the node is added at the default position | `palette-menu.tsx:38-51`, the position from `getOptimalNodePosition` |
| drags a group button onto the canvas | the menu opens **at the drop position**, and the entry picked then is placed there | `use-toolbar-drag-drop.tsx:90-93`; `palette-menu.tsx:40-47` reads `dropPosition` before the default |
| drags a group button anywhere else | nothing | `use-toolbar-drag-drop.tsx:81-85` returns when the drop misses the canvas |
| drags a menu entry | not possible: an entry is a `ContextMenu.Item` with an `onAction` and nothing else | `palette-menu.tsx:63-66`; no part of `palette-menu.tsx` uses `useDraggable` |

So the five menus are 2.0's existing behaviour with no new mechanism: a click adds, dragging the
**button** opens the menu where it was dropped, an **entry** is never dragged. While a button is being
dragged the overlay shows the button's own label, `Logic` (`use-toolbar-drag-drop.tsx:107-133`). The
view control `dragLock` takes no part in any of this: it decides what a mousedown on the empty canvas
does, never what a menu or a button does (`calculator-sheet.tsx:536`).

### An entry shows its symbol and its name

An operation has one key today, `tools.words.nodes.operations.<id>` (`operationLabelKey`,
`tools/words/node-types/operation/model.ts`), and its value is the **symbol** - `AND`, `<<`, `ROL`
(`i18n/languages/en/tools/words.ts:96-104`). It is drawn in three places: the toolbar button, the node
header, the export. A menu of symbols alone is a puzzle (`BIT`? `PARITY`?), so an entry says both:
`ADD  Add`, `ROL  Rotate left`.

| Part | Where it comes from |
| --- | --- |
| the symbol | `tools.words.nodes.operations.<id>`, unchanged, so no existing node's header or export text moves |
| the name | `tools.words.nodes.operationNames.<id>`, new, in [i18n](#8-i18n) |
| the entry's text | one string: `t(entry.labelKey) + '  ' + t(entry.nameKey)`, one expression at `palette-menu.tsx:65` |
| the fields | `nameKey?: TranslationKey` on `PaletteItem` (since task 110 the node canvas library's `features/node-canvas/kinds/types.ts`), carried onto `PaletteEntry` (`PaletteEntryBase`, `features/node-canvas/kinds/palette.ts`) by `entriesOf` (the library's `paletteEntriesOf`) |

Two keys rather than one key holding `+  Add`: the symbol is already the header of every stored node,
and a word in it would change what those nodes show. An entry without a `nameKey` renders as it does
today, so the `number` group and its two buttons are untouched.

The columns of symbols do not line up, and that is the one thing this shape cannot do:
`MenuItemProps.label` is a plain `string` (`src-app/ui/menu/types.ts:20`), so the two parts travel as
one string and no box holds the symbol at a fixed width. The existing slot that would line things up is
`shortcut` (`src-app/ui/menu/types.ts:22`), which is right-aligned and would put the symbol on the wrong
side. Lining them up means changing the menu item, which is more than an entry is worth.

### Why the five menus stay on bar 1

Measured in Chrome Beta against the dev build (one new calculator sheet, default zoom, widths are the
viewport):

| | bar 0 group | bar 1 group | a third row appears below |
| --- | --- | --- | --- |
| today | 627.6 px (7 buttons) | 372.6 px (7 operation buttons) | 1484 px |
| bar 0 with a Switch button | 701.2 px (+73.6) | 372.6 px | 1544 px |
| bar 0 with a Switch, bar 1 as five menus | 701.2 px | **334.5 px** (−38.1) | 1504 px |

The toolbar is two rows even at a 1884 px viewport, the zoom chip already on the second: it wraps instead
of scrolling (`flexWrap: 'wrap'`, `calculator-sheet-toolbar.tsx:192`), and that is how 2.0 ships. At
1070 px, the width of the user's screenshot, all three layouts show three rows, with bar 0 alone on the
first row carrying its 627.6 px to 701.2 px of buttons.

So bar 0 is the row with no room, and the arithmetic says the same: the Switch costs bar 0 73.6 px and
five menus give 38.1 px back on bar 1, which lands the toolbar 20 px earlier into a third row instead of
60 px earlier, and keeps a fourth row off screen down to 804 px instead of 844 px. Moving the menus onto
bar 0 to make room would empty bar 1 of everything and put the pressure where it already is; the Switch
goes beside the two buttons that create a value, and the five menus stay where the operations are today.

---

## 6. The node body

The body keeps 2.0's shape: a header carrying the operation's label, the result in a
`CompactNumberView`, and on the gates a `- n +` stepper for the input count. No result, no value:
`?`. Three controls are new, an amount stepper, a target-width picker, and the option rows under
the value (F7). In the sketches below the letter or word after an `o` is that dot's label, and
`ConnectionDot` draws a label **inside** the node beside its dot, so on an amount operation the
words own the left column and the result display starts to the right of them. Flag dots draw no
mark: their row's text is the port's label.

```
  <<, amount from the control          ROL, the widest word label; from
  +==============================+     F7 on a flag is an option row
  |<<                            |     here too, and its dot a bare one
  |                              |     +==============================+
  | o  VALUE       ( 64 )o       |     |ROL                           |
  | o  SHIFT                     |     |                              |
  |    amount  - 3 +   0..8      |     | o  VALUE       ( 32 )o       |
  |                              |     | o  ROTATE                    |
  +==============================+     |    amount  - 2 +   0..7      |
                                       |  [x] Carry (CY) ----------o  |
                                       +==============================+
  words on the left edge               ROTATE is 45.5 px, the widest

  <<, amount from SHIFT (holds 200)    ADD, Wrap on (F7, F8): the value
  +==============================+     centered, the options under it,
  |<<                            |     each flag dot anchored to its
  |                              |     row
  | o  VALUE        ( 8 )o       |     +==============================+
  | o  SHIFT                     |     |ADD                           |
  |    amount  - 8 +  greyed     |     |                              |
  |    tooltip: clamped from 200 |     | o  A  ----.                  |
  +==============================+     | o  B  ----'.    ( 0 )o       |
   the control shows the clamped 8     |  [x] Wrap at input width     |
   (from F7 on its carry, too, is      |  [x] Carry (CY) ---------o   |
   a row with a bare dot)              |  [ ] Overflow (OV) ------o   |
                                       +==============================+
                                       the row text is the port's label

  AND: 2.0 as it is, letters and all   RESIZE, a target width
  +==============================+     +==============================+
  |AND                           |     |RESIZE                        |
  |                              |     |                              |
  | o  A  ----.                  |     | o  A  ----.     ( 16 )o      |
  | o  B  ----'.     ( 1024 )o   |     |   to [ 16 ]   A is 8 bits    |
  | o  C                         |     |   8  16  32  ...    64 ...   |
  |    - 2 +   the input count   |     |                              |
  +==============================+     +==============================+
  the spinner 2.0 already draws       the widths a value can be saved at

  LT, a 1-bit result                   BIT, the third word pair
  +==============================+     +==============================+
  |LT                            |     |BIT                           |
  |                              |     |                              |
  | o  A  ----.                  |     | o  VALUE       ( 1 )o        |
  | o  B  ----'    ( 1 )o        |     | o  BIT                       |
  |             reads 1 BIT      |     |    bit  - 0 +    0..7        |
  |                              |     |                              |
  +==============================+     +==============================+
  a letter pair, and 1 BIT            VALUE and BIT, port ids unchanged
```

- **Header:** the operation's label, as today, from
  `tools.words.nodes.operations.<stored id>`.
- **Result:** `CompactNumberView` at the result width, centered exactly as on every other node -
  the options never sit beside it (F7). 2.0 passes it `bits` and never a sign
  (`nodes/operator/operator-node.tsx:86-91`), so it always reads the pattern unsigned; 4.1 passes
  the value's own sign, which is the display change listed in [Where a 2.0 file
  changes](#where-a-20-file-changes).
- **Input count stepper:** unchanged, on the six input gates only.
- **Amount control:** on the six amount operations, the stepper of [Amounts](#amounts). It is always
  there, under the word labels. A shift dropped on an empty sheet offers `0 .. 1024` until a value
  arrives on the `VALUE` dot, then it offers `0 .. width`.
- **Amount from the port:** the control stays **visible and disabled**, and shows the amount actually
  used rather than the stored one. With 200 on `SHIFT` at 8 bits it reads `8`, greyed, and its tooltip
  says "clamped from 200". A control that vanished would leave a node whose shift amount you cannot
  read, and one that showed the stored `200` would show a number the node is not using. The stored
  `amount` is not touched: unplug `SHIFT` and the node shifts by what the control holds.
- **Target width:** on `sign-extend`, `zero-extend`, `truncate` and `resize`, the widths a value can
  be saved at, `8 .. 1024`, with A's own width marked. There is no 1, see
  [Width and sign](#width-and-sign).
- **Option rows:** under the value, one row per option, at the normal size of the app's node
  controls (F7). The six wrapping operations show the "Wrap at input width" switch as their first
  row; the flag rows follow, and they show only while Wrap is on (F8). Each flag row's
  right-aligned text is that port's label - the translatable word and the untranslated mark,
  `Carry (CY)` - exactly as the Number node's `Mapper` label is, and the port's dot rides the
  right edge at the row's height: `positionMode: 'anchor'`, the row as `anchorId`, the same
  mechanism as the Number node's `mapper-a` port and the selector rows. Ticking a box adds the
  dot, unticking removes it, and the node grows in height to hold the rows.
- **No value:** `?`, as today.

The minimum size stays `360 x 146` (`node-types/kind-looks.ts`) and the word labels are what
that size has to absorb: they claim the first 68 px of the width, as measured in [The labels
fit](#the-labels-fit), which leaves the result display about the 290 px it has today, and the flag labels
on the right edge cost under 20 px each. What the three new controls add to the node's **height** cannot
be measured before they exist, so that is an implementation check, listed per task in the report.

## 7. More menu, copy text, export

Operations have no more menu today and no `copyText`, so "Copy all values" is missing for them.

Proposal: `copyText` for an operation returns its result as one line, `null` with no result:

```
Value: -3
Carry: 0
Overflow: 1
```

Flag lines appear only for flags that are on. One line matches the monitor's `<label>: <value>`
shape without pretending an operation has rows.

Export takes its content from the node's body, so it follows automatically. The row of the export
table in `EXPORT.md` changes in one cell:

| | today | with this spec |
| --- | --- | --- |
| `operation`, Sign chip | "the result's (unsigned, as on screen)" | "the result's (its own sign, as on screen)" |

Flag dots export as their own labelled ports with a 1 or a 0, like any other port.

## 8. i18n

New labels go in the existing map at `tools.words.nodes.operations` in
`src-app/i18n/languages/en/tools/words.ts`, keyed by stored id. The seven existing keys do not move
and do not change.

```ts
operations: {
  // 2.0, unchanged
  'bitwise-and': 'AND', 'bitwise-or': 'OR', 'bitwise-xor': 'XOR', 'bitwise-not': 'NOT',
  'shift-left': '<<', 'shift-right': '>>', 'shift-right-unsigned': '>>>',
  // arithmetic: mnemonics, not symbols (F6); the names below still spell them out
  add: 'ADD', sub: 'SUB', mul: 'MUL', div: 'DIV', mod: 'MOD',
  negate: 'NEG', absolute: 'ABS', min: 'MIN', max: 'MAX',
  // bits: mnemonics, not symbols (the user, 2026-11-04); the names below still spell them out
  'rotate-left': 'ROL', 'rotate-right': 'ROR', popcount: 'POPCNT',
  'leading-zeros': 'CLZ', 'trailing-zeros': 'CTZ', 'highest-bit': 'MSB',
  parity: 'PARITY', 'bit-test': 'BIT',
  // compare: mnemonics like the rest (the user, 2026-11-04)
  equals: 'EQ', 'not-equals': 'NE', 'less-than': 'LT', 'less-or-equal': 'LE',
  // width and sign
  'sign-extend': 'SEXT', 'zero-extend': 'ZEXT', truncate: 'TRUNC', resize: 'RESIZE',
  'as-signed': 'SIGNED', 'as-unsigned': 'UNSIGNED',
},
```

Every key above is a stored id and nothing else: `operationLabelKey` builds the key as
`tools.words.nodes.operations.${operation}`, so an id and its label key cannot drift apart. Adding
an operation means adding both in the same place.

Labels stay ASCII, as the 2.0 ones are. A menu of symbols alone is a puzzle (`BIT`? `PARITY`?), so every
operation gets a **name** too, for the palette entry only - see
[An entry shows its symbol and its name](#an-entry-shows-its-symbol-and-its-name). One map beside
`operations`, the same 34 keys, reached through `PaletteItem.nameKey`:

```ts
operationNames: {
  // 2.0's seven, the names behind the symbols
  'bitwise-and': 'And', 'bitwise-or': 'Or', 'bitwise-xor': 'Xor', 'bitwise-not': 'Not',
  'shift-left': 'Shift left', 'shift-right': 'Shift right', 'shift-right-unsigned': 'Shift right, zeros',
  // arithmetic
  add: 'Add', sub: 'Subtract', mul: 'Multiply', div: 'Divide', mod: 'Remainder',
  negate: 'Negate', absolute: 'Absolute', min: 'Minimum', max: 'Maximum',
  // bits
  'rotate-left': 'Rotate left', 'rotate-right': 'Rotate right', popcount: 'Pop count',
  'leading-zeros': 'Leading zeros', 'trailing-zeros': 'Trailing zeros', 'highest-bit': 'Highest bit',
  parity: 'Parity', 'bit-test': 'Bit test',
  // compare
  equals: 'Equals', 'not-equals': 'Not equals', 'less-than': 'Less than', 'less-or-equal': 'At most',
  // width and sign
  'sign-extend': 'Sign extend', 'zero-extend': 'Zero extend', truncate: 'Truncate', resize: 'Resize',
  'as-signed': 'Read signed', 'as-unsigned': 'Read unsigned',
},
```

A name is never drawn in a node header or an export, so a locale can shorten these without changing what
a stored node shows. `LE` is `At most` rather than `Less or equal` because the menu column is narrow and
the reading is the same. Only the operation entries carry a `nameKey`, so no other group's menu changes.

New keys alongside, for the parts the labels do not cover:

| Key | English |
| --- | --- |
| `tools.words.nodes.operationsMenu.logic` / `.math` / `.bits` / `.compare` / `.width` | `Logic` / `Math` / `Bits` / `Compare` / `Width` - the five bar 1 buttons |
| `tools.words.nodes.operationAmount` | `Amount` |
| `controls.amountStepper.clamped` | `Clamped from {{amount}}` |
| `tools.words.nodes.operationTargetBits` | `To` - the word before the target-width picker, and its accessible name |
| `tools.words.nodes.operationTargetBitsOption` | `{{bits}} bits` - one entry of the picker |
| `tools.words.nodes.operationTargetBitsUnset` | `Unset` - the picker with no stored target |
| `tools.words.nodes.operationTargetBitsOfA` | `A's width` - the mark beside A's own width in the list |
| `tools.words.nodes.operationFlag.carry` / `.borrow` / `.overflow` | `Carry` / `Borrow` / `Overflow` - the word part of a flag row; the node appends the untranslated mark, `Carry (CY)` (F7) |
| `tools.words.nodes.operationWrap` | `Wrap at input width` - the body's width switch, the six wrapping operations (F8) |
| `tools.words.nodes.operationInvalid.divideByZero` | `Division by zero` |
| `tools.words.nodes.operationInvalid.bitOutOfRange` | `Bit is past the value's width` |
| `tools.words.nodes.operationInvalid.noSetBit` | `No bit is set` |
| `tools.words.nodes.switch` | `Switch` - the node header and the palette button, `view.titleKey` |
| `tools.words.nodes.switchOn` / `.switchOff` | `On` / `Off` - the word beside the toggle |
| `tools.words.nodes.switchToggle` | `Switch state` - the accessible name of the toggle, `aria-checked` carrying the value |

The Switch keys are the whole of that kind's text; see [The Switch node](#10-the-switch-node). Step 4 of
[NODE_KINDS.md](../NODE_KINDS.md) is the rule behind the last row: no user-visible text is hard-coded,
`aria-label`s included, because the export takes its text from the screen (`NODE_KINDS.md:183-186`).

The port tooltips of [Tooltips, per operation](#tooltips-per-operation) are one key each under
`tools.words.nodes.operationPort`: `value`, `firstValue`, `secondValue`, `subtrahend`, `minuend`,
`dividend`, `divisor`, `shiftBy`, `rotateBy`, `bitToRead`, `leftValue`, `rightValue`, `result`, `sum`,
`difference`, `lowHalf`, `quotient`, `remainder`, `count`, `bit01`, `oneOrZero`, `valueToResize`,
`atTargetWidth`, `otherReading`. `bit01` is the `bit-test` result ("That bit, 0 or 1"), `oneOrZero`
the comparisons' ("1 or 0").
They are separate keys rather than one string with a placeholder because German and Russian differ per
operation, not per position.

Port `label` strings stay raw strings (`A`, `B`, `SHIFT`, `ROTATE`, `BIT`), as they are today, for
the reason in [Labels are not translated](#labels-are-not-translated). The `description`, which is
the tooltip, is the i18n key. The flag marks (`CY`, `BW`, `OV`) are untranslated for the same
reason; since F7 they appear inside the row text rather than on the dot.

## 9. Format

For the operations: one node kind, one stored field with more values, four optional fields. The
[Switch node](#10-the-switch-node) adds a second stored type and is specified there, format rows
included.

```jsonc
{ "id": "n7", "type": "operation", "operation": "add", "x": 12, "y": 8 },
{ "id": "n8", "type": "operation", "operation": "shift-left", "amount": 3, "flags": ["carry"] },
{ "id": "n9", "type": "operation", "operation": "sign-extend", "targetBits": 64 },
{ "id": "n10", "type": "operation", "operation": "add", "wrap": true, "flags": ["carry", "overflow"] }
```

`OperationNodeV2Schema` gains `amount: optional(int())`, `targetBits: optional(ResolutionSchema)`,
`flags: optional(array(flagEnum))` and `wrap: optional(boolean())`, and
`NODE_SUBTYPES.operation.known` gains the 27 new ids. `wrap` absent or false means Grow, true means
Wrap (F8); `create()` writes nothing and the writer writes it only when true, and a reader drops it
on operations other than the six it applies to.

### Ready to paste into `DOCUMENT_V2.md`

In the node table, replace the `operation` row's fields with:

> | `operation` | `operation` | `inputCount`, `amount`, `targetBits`, `flags`, `wrap` | `operation` is one of
> the ids in `NODE_SUBTYPES.operation`; it names the calculation. `inputCount` (2 to 6) is how many
> receivers an input gate has. `amount` is a shift, rotate or bit-test amount; a node without it takes
> the amount from its `input-b` port, and a reader never supplies a default. `targetBits` is the width
> a width-changing operation writes to. `flags` lists the extra result ports the node exposes, from
> `carry`, `borrow`, `overflow`; an unknown entry is dropped and the rest apply. `wrap` marks an
> arithmetic node that wraps its result to the widest operand's width; absent or false means the node
> grows to the smallest width that holds the exact result, and a reader drops the field on operations
> other than `add`, `sub`, `mul`, `div`, `negate`, `absolute`.

Under "Unknown fields", after the existing sentence:

> Optional fields that only add behaviour (`amount`, `targetBits`, `flags`, `wrap`) are dropped by a
> build that does not know them, and the node keeps working without it. A build that does not know
> the `operation` value treats the node as unknown and keeps it whole, so a new operation can never
> be read as an old one.

### What each field costs in an older build

| Field | A 2.0 build reading it | Effect |
| --- | --- | --- |
| a new `operation` id | unknown node, kept whole | visible, nothing silently wrong. The intended safety property of the design |
| `inputCount` | understood | unchanged |
| `targetBits` | dropped | rides only on the four width operations, all unknown ids to 2.0, so the node is already opaque. No drift possible |
| `flags` | dropped | the flag dots are gone and anything wired to one has no value. Only the three shifts can lose a flag this way, because every other flag operation is a new id. See below |
| `wrap` | dropped | it rides only on the six arithmetic ids, all unknown to 2.0, so the node is already opaque. No drift possible |
| `amount` | dropped | **no value, not a shift by 0.** With the field gone the amount can only come from `input-b`, and a node whose amount port is unconnected has no value: `computeOperation` returns early when an operand is missing (`tools/words/node-types/operation/model.ts, 210, 236`), so `shiftValue` is never reached |
| `ComputedValue.signed` | not in the file | no effect |

Two of these fields ride on ids that 2.0 already understands, so they are the two worth following
through, and both end in the same place: **the node has no value.** A 2.0 user sees a `?` and an amount
dot that no wire leads to, not a number that happens to be wrong. No field in this spec can change a
number an older build computes; the only 2.0-visible cost is cosmetic.

### What 2.0 does with a port that is not there

A dropped `flags` field can leave a wire behind, so this was traced through 2.0's code end to end. A
2.0 build reading a file with `carry` wired out of a shift:

- **the edge is kept.** An edge is `{ from: { node, port }, to: { node, port } }` and `port` is any
  string (`src-shared/typescript/format/words/schema.ts:368-374`), so the reader has nothing to reject,
  and no load path prunes edges. `tools/words/edit/connection-helpers.ts` says the same for unknown kinds: a
  node's "edges are kept, not drawn"
- **nothing draws it.** Dots come from the port definitions (`src-app/features/node-canvas/nodes/base-node.tsx:59-63`, fed by
  `modelOf(node).ports(node)`), so a dropped flag has no dot, and the line's path is written from the
  two measured ports: `getPortWorld` returns `null` for a port the node does not have
  (`src-app/features/node-canvas/engine/node-canvas-engine.ts:324-327`) and `updateEdge` then writes an empty path (`:561-568`)
- **it carries no value.** A node's `compute` returns one entry per port it knows, so a `carry` nobody
  declares has no entry and the receiver reads `null`
- **it is not red.** Invalidity comes from a node's own rules, a loop, or an invalid transmitter
  (`tools/words/edit/connection-helpers.ts`); a missing source port is none of those. The receiver looks
  like an input with nothing wired to it, which is 2.0's ordinary no-value state
- **and it survives the save.** `calculatorSheetToJson` writes the sheet's edges as they stand
  (`src-shared/typescript/format/words/serialize.ts:105-114`)

So the wire is kept, invisible, and valueless, and it works again when the file goes back to a build
that declares the port. The alternative, dropping unknown-port edges on read, would destroy a
connection the user cannot see, which is the one outcome worth avoiding.

No `DOCUMENT_V2.md` decision (D1 to D12) is touched. `hasUnknownKind`, the opaque path, the version
rules and the number-format rules are all reused as they stand. [The Switch node](#10-the-switch-node)
adds one stored type and changes no decision either.

## 10. The Switch node

Decided with questions 1 and 2 on 2026-11-03: 4.1 gains a Boolean **input** to go with the LED monitor,
so a light on the sheet has something a user sets. The other way to get a 1-bit value onto a sheet was a
Number typed 1 bit, which is question 2's `no`: it needs `1` in `ResolutionSchema`
(`src-shared/typescript/format/words/schema.ts:49`) and a 2.0 build refuses a document whose Number holds
a width it has never seen. The Switch is what that answer was waiting for: it computes a 1-bit value and
**stores no width at all**, so the promise in [1-bit values](#1-bit-values), that no 4.1 file writes a
1-bit width, holds with a Boolean node in the format. It is also the only way a sheet gets a 1-bit
constant, since a Number cannot be 1 bit.

### What it is

| | The Switch |
| --- | --- |
| Kind | `switch`, a new **type**, `type: "switch"`. Not a subtype of `number`: a Number's fields are `int`, `intResolution` and `signMap`, a Number Link's is `refId`, and a Switch shares none of them. `NODE_SUBTYPES` (`src-shared/typescript/format/words/schema.ts:181-204`) is for a type whose subtypes share one shape |
| Stored | `{ id, type: "switch", x, y, on }`, where `on` is a JSON boolean and is required |
| Ports | one transmitter, `output`, at `x: 1, y: 0.5` - the Number's output position (`tools/words/node-types/number/model.ts`). No receiver: there is nothing to combine |
| Value | `{ value: 1n, bits: 1 }` when on and `{ value: 0n, bits: 1 }` when off. Unsigned, one bit, no width field, no sign field. It is one more consumer of the 1-bit decision: `ComputedValue` (`tools/words/node-values.ts`) and `BitIntResolution` (`src-shared/typescript/domain/blocks.ts:3`) gain `1` and nothing else does |
| Colour | the Number's token, `number`: both are inputs ([Colours](../NODE_KINDS.md#colours)) |

### The body, and what a click does

```
  off, what create() writes   on, after one click on the body

  +==============================+   +==============================+
  |Switch                        |   |Switch                        |
  |                              |   |                              |
  |   Off  [(o)     ]  On     o  |   |   Off  [     (o)]  On     o  |
  |                              |   |                              |
  +==============================+   +==============================+
  off: the knob at the left, `Off`    on: the knob at the right, the
  emphasised, the track neutral       track in the primary colour, `On`
                                      emphasised

  the row below the header is the control: a scaled-up Joy `Switch` with `Off` on its left and
  `On` on its right; the dot on the right edge is `output`, one bit, unsigned, and has no label.
```

The header carries the kind's name, `Switch`; there is no per-operation label because there is no
operation. The control is Joy UI's `Switch` (`import Switch from '@mui/joy/Switch'`, decided, question
23, 2026-11-03): a visual track and knob, scaled up through its CSS variables (`--Switch-trackWidth`,
`--Switch-trackHeight`, `--Switch-thumbSize`) to read at node size, with `startDecorator` `Off` and
`endDecorator` `On` (`switchOff` / `switchOn`). The label of the current state is emphasised and the
other dimmed, so the state reads from the words as well as from the knob. The track's checked colour is
the app's primary one, as the checkboxes': on the node's light accent the white knob wouldn't show. Joy renders a real `<input type="checkbox" role="switch">`, so the keyboard
reaches it, and its accessible name is `tools.words.nodes.switchToggle` like every other one in the app
(the Composer's two steppers are the precedent, `nodes/composer/integer-words-composer-controls.tsx:39,59`).
A click on the switch or on either word flips the node; the rest of the body does nothing.

| The worry | Why it is not one |
| --- | --- |
| a click fighting a drag | a node is dragged **by its header** and nowhere else: the header's own `onMouseDown` calls `onDragStart` (`nodes/base/node-header.tsx:45-51`), and the sheet's handler says so in its comment, "Drag a node by its header" (`features/sheets/calculator-sheet/calculator-sheet.tsx:364-367`). A mousedown in the body never starts a move, which is what leaves the body free to be a button |
| a click also doing something else | it brings the node to the front, which is what a click on any node does (`calculator-sheet.tsx:277-279`, `handleNodeClick`, reached through the node canvas library's `NodeShell`, `features/node-canvas/nodes/node-shell.tsx`) |
| space held to pan | the toggle ignores the click while `spacePressed`, the prop the sheet already hands every node (`calculator-sheet.tsx:573`) and the header honours for the same reason (`node-header.tsx:48`) |
| the drag lock setting | it never reaches this: a mousedown inside a node does not pan the canvas in either setting (`calculator-sheet.tsx:536`, `isInsideNode`), and locked is the default (`stores/words-settings.ts:25`) |
| the toggle's mousedown bubbling out | it stops propagation on mouse down, the pattern the Number node uses for the one action in its body (`nodes/number/number-node.tsx:79-85`) |

`create()` writes `on: false`. A node that lights an LED the moment it is dropped answers a question the
user has not asked yet, and Off is the state where the sheet says nothing.

### A missing or broken `on`

`on: boolean()` with no default, in the schema and in `serialize.ts`. A `switch` node without `on`, or
with `"on": "yes"`, **fails the document** with the ordinary field error. The precedent is exact: "A
Number without `int`/`intResolution` is refused (`notToolDocument`)" (`DOCUMENT_V2.md:137`), for the same
reason - a value field carries a value. There is no softer path available either: a node of a *known*
kind with invalid fields is not taken as opaque (`DOCUMENT_V2.md:196`), so the choice is read it or
refuse it.

No default, which is what the round asked for: a default here is a value on a wire. `on: true` would
drive an LED nobody turned on and write itself into the file at the next save; `on: false` would quietly
rewrite a file whose `on` a hand edit had lost. Refusing the document says *this file is broken*, once, in
the one place the app already says it. `create()` is the only code that decides a starting state.

### The two rows to paste into `DOCUMENT_V2.md`

In the node table (`DOCUMENT_V2.md:135-143`), after the `monitor` row:

> | `switch` | `on: boolean` | A **Switch**: a Boolean input with no width of its own. `on` is required and never defaulted; a node without it is refused (`notToolDocument`), as a Number without `int` is. Its value is one bit, unsigned: 1 when `on`, 0 when not. No other field in this format holds a 1-bit width |

In the D7 table of known types (`DOCUMENT_V2.md:200-208`), in the same shape as the `number` row:

> | `switch` | – | |

and one sentence under that table: *`switch` is new in 4.1: a build that does not know the type keeps the
node opaque (D7).* In code that is `'switch'` in `KNOWN_NODE_TYPES` (`schema.ts:313-321`) and a
`SwitchNodeV2Schema` arm of the nodes union (`schema.ts:397`); `NODE_SUBTYPES` gains nothing, there is no
subtype, and `format/words/index.ts` exports nothing new.

### What a 2.0 build does with it

Traced through 2.0's code. A `type` this build has never seen is unknown by type, so the node is opaque:

- `hasUnknownKind` decides it on the first test, `KNOWN_NODE_TYPES.includes(node.type)`
  (`src-shared/typescript/format/words/schema.ts:338-341`, the list at `:313-321`)
- the reader takes it through `OpaqueNodeV2Schema` (`:355-366`), the second arm of the nodes union at
  `:397`: a `looseObject` of `NodeCommon` plus any `type`, checked and not rebuilt, so `on` and the field
  order survive the read and are written back as they were (`serialize.ts:98-103`)
- its wires are kept: `normalizeEdges` keeps every edge whose two endpoints are nodes of the sheet
  (`:377-388`)
- it draws nothing and computes nothing: an unregistered kind has no model, so `modelOf(node)` is `null`
  and `modelOf(node)?.compute(node, inputs, …) ?? []` yields no port values
  (`tools/words/node-values.ts`) while `modelOf(node)?.ports(node) ?? []` yields no dots
  (`tools/words/edit/connection-helpers.ts`). Whatever is wired to the Switch's output reads `null` and shows
  `?`
- on screen it is the plain frame named after its kind (`nodes/unknown/unknown-node.tsx`,
  `DOCUMENT_V2.md:223-226`), which is the honest answer: a kind this build cannot draw, not a switch
  stuck Off

So the cost of the new type is a grey box named `switch`, a file that stays whole, and no value through
it: no silent 0, and no refusal. That is the same shape as a new operation id in
[What each field costs in an older build](#what-each-field-costs-in-an-older-build), which is the
property this spec is built on.

### Its files

A new **type** is the longer of the two paths in
[NODE_KINDS.md](../NODE_KINDS.md#adding-a-kind): the subtype steps "plus `KNOWN_NODE_TYPES` and a schema
in `schema.ts`" (`NODE_KINDS.md:193`), and a component and a more menu of its own (`NODE_KINDS.md:172-173`).

| Step | The Switch |
| --- | --- |
| 1. stored form (`NODE_KINDS.md:147-155`) | `SwitchNodeV2Schema` and `'switch'` in `KNOWN_NODE_TYPES` (`schema.ts`); `case 'switch'` in `knownNodeToJson` (`serialize.ts:32-96`); `Switch: 'switch'` in `CalculatorNodeTypes` and one variant of `CalculatorNode` (`src-shared/typescript/tools/words/domain/nodes.ts:10-18`, the union from `:87`); the two `DOCUMENT_V2.md` rows above, with a fixture and a codec test |
| 1b. editing it (`NODE_KINDS.md:158-161`) | `setSwitchNodeOn(sheetId, nodeId, on)` in `tools/words/edit/calculator-sheet.ts` with its test, the document-store action beside it, and the forwarding calculator-store action the component calls - the three layers `setComposerWords` walks through (`NODE_KINDS.md:250-251`) |
| 2. the kind's folder (`NODE_KINDS.md:162-166`) | `tools/words/node-types/switch/model.ts`: `create(at)` returns `{ id: nanoid(), type: 'switch', x, y, on: false }` (the Number's `create` is the shape, `tools/words/node-types/number/model.ts`); `ports()` returns the one transmitter; `compute(node)` returns `[['output', { value: node.on ? 1n : 0n, bits: 1 }]]`; `value(_node, ports)` returns `ports?.get('output') ?? null`; no `invalidPorts`, because a Switch is never wrong; `copyText` below. `definition.ts` is `...model`, `view`, `palette` |
| 2b. the body (`NODE_KINDS.md:168-173`) | `nodes/switch/switch-node.tsx` with its `.module.scss`, built on `NodeShell`, `NodeHeader` and `BaseNode`; `minSize: { width: 200, height: 92 }`, a guess until measured in the browser as every `minSize` is (the Number's is 200x149, `node-types/number/definition.ts:15`) |
| 2c. export (`NODE_KINDS.md:175-180`) | no code: the export draws what is mounted. The track, the knob and the word are the node's content, so they are drawn; the only skips are the header's hover-only buttons, which `NodeHeader` already marks (`nodes/base/node-header.tsx:68,82`) |
| 2d. the more menu | `view.moreMenu` names `MonitorNodeMoreMenu` (`nodes/monitor/monitor-node-more-menu.tsx:29`), which shows Copy All Values for **any** kind with `copyText` and formats only for a Number monitor - the reuse the Endianness Converter makes (`NODE_KINDS.md:258-266`). A Switch has no formats to hide, so it costs nothing |
| 2e. the colour | `view.colorToken: 'number'`, the Number's ([Colours](../NODE_KINDS.md#colours)) |
| 3. the lists (`NODE_KINDS.md:181-182`) | `NODE_MODELS.switch` in `tools/words/node-types/models.ts`, `NODE_DEFINITIONS.switch` in `node-types/registry.ts`, one line and one import each |
| 4. text (`NODE_KINDS.md:183-186`) | `switch`, `switchOn`, `switchOff`, `switchToggle`, in [i18n](#8-i18n). That is the kind's whole vocabulary |
| 5. spec | this section, because the Switch exists for the LED monitor and the plan's "Boolean input (switch)" line is answered next to what it drives. The kinds table in [NODE_KINDS.md](../NODE_KINDS.md#kinds) gets a line and a link; the report carries the wording |
| 6. tests (`NODE_KINDS.md:188-191`) | `tools/words/node-types/models.test.ts` (`kindOf` and `create` for the new kind), `tools/words/node-types/switch.test.ts` for `compute` and `copyText` both ways, the store tests for the edit action, and the codec test and fixture for the type |

`NODE_KINDS.md:172-173` says a new type gets a more menu of its own, and step 2d is the deliberate
exception: that menu already carries the only item a Switch has, and the sheet mounts each menu component
once. A one-item `SwitchNodeMoreMenu` is the alternative, if a monitor's menu on an input node reads wrong
in the tree.

The palette (`node-types/palette.ts`) has one entry for it in the `number` group at `order: 2`, after
Number (0) and Number Link (1).

```
bar 0, as proposed:  [ Number ][ Number Link ][ Switch ] ( Mapper v )( Selector v )( Composer v )( Converter v )( Monitor v )
```

A direct, draggable button, because that is what the group's other two are: dragging an entry button
creates the node at the drop point (`use-toolbar-drag-drop.tsx:94-96`) and clicking one creates it at the
default position (`calculator-sheet-toolbar.tsx:135-143`). `number` is the group that means "put a value
on the sheet", which is what a Switch does, and the alternative - a `switch` group of its own - adds a
sixth button to the row that has no room, which is what
[Why the five menus stay on bar 1](#why-the-five-menus-stay-on-bar-1) measures.

### Its value in the rest of the app

- **copy text.** `Value: 1` when on and `Value: 0` when off, the same first line as every other kind
  ([More menu, copy text, export](#7-more-menu-copy-text-export)). A Switch always has a value, so
  `copyText` never returns `null` and "Copy all values" is never greyed out on it - the only kind that
  cannot be valueless (`NODE_KINDS.md:107-119`). The line is built in the model, which is where the other
  kinds build theirs and why models do not translate.
- **the LED monitor.** the monitor's rule is unchanged: any width, lights on non-zero. The Switch is how a
  user tests one without building a comparison first, and the pair is what a 4.1 sheet shows a beginner.
- **spec 2.** a gate whose input is a Switch is the first thing anyone draws with gates, so the node is
  also the test fixture for the composites spec.
- **implementation.** it is built in the last task, with the LED monitor, and its browser checks are
  listed there in the report: both states at 100% and at the minimum zoom, the toggle by keyboard, the
  node in an exported SVG and PNG in both states, and a `switch` node read by a 2.0 build showing the
  unknown-kind frame.

## Not in 4.1

| | Why |
| --- | --- |
| NAND, NOR, XNOR, buffer, gate drawings, composites | spec 2 in the plan. This spec settles the rules they build on, see [Logic](#logic) |
| `mul-wide`, and any double-width result | one result port is the shape 4.1 keeps. The plan asks "32 bits wrapped, or the full 64 bits (an option?)": wrapped, and no option, because an option on `mul` is a second output shape on every operation |
| `greater-than`, `greater-or-equal` | swap A and B, decided with the signed and unsigned variants (report question 17) |
| a Number node typed 1 bit | needs `1` in `ResolutionSchema`, which is a format change. [The Switch node](#10-the-switch-node) is how a 1-bit constant gets onto a sheet without one |
| per-input invert on the gates | a stored invert flag on a gate 2.0 knows changes that build's result silently |
| a Boolean flag on every operation | only the operations listed in [Flags](#flags) can raise one |

The LED monitor is in 4.1 and is not this spec's subject. It is specified, as built, in
[MONITOR.md](MONITOR.md#led-monitor-monitorled) (it was proposed there as "Boolean Indicator (LED)
Monitor"), where its input is a value of any width and it lights when that value is non-zero. That proposal does not
depend on the 1-bit decision either way, so nothing in it goes stale; what 4.1 adds is that the value
arriving at it is now usually 1 bit, from a comparison, `bit-test`, `parity`, a flag or the
[Switch](#10-the-switch-node). The report carries one paste-ready sentence for MONITOR.md, and the two
nodes are the same implementation task, because each is the other's check. The report also recommends
taking that task last, so that a phase which tightens can drop it without touching any operation.

## Implementation

Five tasks and a docs task, sized in the report's split. All six are done, in 4.1.0:

1. **Foundation.** Done: task 72, PR #39. `signed` on `ComputedValue` and in `sameValue`; `1` in the
   two value lists; the consumer tests of the 1-bit table in [1-bit values](#1-bit-values); the
   shared helpers (`widthOf`, `widen`, `amountFor`, `targetFor`, `flagsFor`); `operations.ts` with
   the seven existing operations moved in unchanged; the five palette menus, their `operationNames`
   keys and the `nameKey` field; the port tooltips and the `CY` / `BW` / `OV` labels. Small and wide
   rather than large: no display guard turned out to be needed, but every later task reads
   `ComputedValue`.
2. **Arithmetic.** Done: task 73, PR #40. `add`, `sub`, `mul`, `div`, `mod`, `negate`, `absolute`,
   `min`, `max`; Grow by default with the per-node "Wrap at input width" switch and the `wrap?`
   field (F6-F8); flags with their row-anchored ports, option rows and copy text, Wrap mode only;
   invalid division by zero.
3. **Bits.** Done: task 74, PR #41. `rotate-left`, `rotate-right`, the counting operations including
   `highest-bit`, `parity`, `bit-test`, the amount control (including its disabled, clamped state),
   and the amount path for the three existing shifts.
4. **Compare, width and sign.** Done: task 75, PR #42. The four comparisons by value, `sign-extend`,
   `zero-extend`, `truncate`, `resize`, `as-signed`, `as-unsigned`, the target-width control and
   `targetBits`, and the `>>` sign change in a commit of its own.
5. **Switch and LED monitor.** Done: task 76, PR #43. The Switch kind end to end as [The Switch
   node](#10-the-switch-node) lists it, its schema and `KNOWN_NODE_TYPES` line and its own fixture,
   the Boolean monitor node, in and out, and the monitor's line in MONITOR.md. The two together,
   because one is the other's test.
6. **Help and export docs.** Done: task 77. The words help page, `EXPORT.md`, the VS Code README
   line, and the kind line in [NODE_KINDS.md](../NODE_KINDS.md#kinds) for the Switch (task 76 added
   it). Rides along with 4.

Each task carries its own tests. The test strategy, the reference for each formula, and the browser
checks are in the report.
