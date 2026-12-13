# Float Operation Nodes

Status: **Approved** (the user, 2026-11-11), with the four recommendations below. Implemented in
4.2.0: tasks 93-95, PRs #65-#67, and the docs in task 96. See [Implementation](#implementation).
Task 92, part 2 of the floating-point plan. It ships in 4.2.0, together with the bits sheet's
floats. The decisions the user made on 2026-11-11 are taken as given; this spec works them out and
settles what they leave open.

Changed after approval (2026-11-11, task 93): E4M3 takes one rule where it has no infinity - its
NaN of that sign stands in wherever IEEE would give ±∞, with the flags IEEE would raise - which
settles two cases the spec left open: `FDIV` of a nonzero E4M3 number by zero gives that NaN with
`DZ`, and `FCVT` of ±∞ into E4M3 gives it in every mode with no flag. Two corrections from T1's
measurements: wide integers also overflow binary32, bfloat16 and binary64 in `ITOF` (2^1024 − 1
into binary64, from 2^128 − 2^119 into bfloat16), and a shift by a binary256 exponent in `FTOI`
costs needless memory and time rather than stopping the value pass. See "NaN, zeros and
infinities", "Flags" and "Conversions".

Changed after approval (2026-11-11, tasks 93 fix 1, 94 and 95, written down in task 96): what the
build did where the spec was silent or placed code elsewhere; no decided rule changed. The
calculator's float code is in two new files beside `operations.ts` and `model.ts`, which call them:
`float-operations.ts` (the 17 operations, their flags, rounding rows and operand ports) and
`float-format.ts` (Auto, its resolution and the invalid rules). `MUX` drops the format tag, because
it passes its input through and an integer operation's result carries no tag.
`CompactNumberView`'s `≈` and hover are opt-in (`floatHints`): the operations' body turns them on,
and the Number monitor's FLOAT row only reads the tag. `ITOF`'s format picker mutes no format, and
its Auto ignores a tag on A, since an integer of any width is a valid input. `FDIV` and `FCVT` are
the tallest nodes, as measured. `npm test` checks every 29th sample case and
`npm run test:float-full` the whole plan. See "Where the work goes", "The result's sign, and the
format tag", "Format and width", "The node body", "i18n" and "The test plan".

The integer operations' spec, [Operation Nodes](OPERATION.md), is the model: the same structure,
the same conventions, and its "Changed after approval" corrections apply here from the start
(upper-case mnemonics, role labels on ordered ports, flags as option rows that anchor their dots).

## Questions for the user

**Answered (the user, 2026-11-11): all four recommendations are taken.** The rest of the spec is
written with them.

1. **Should a float result carry its format?** This would be a new field, `float`, on the value a
   wire carries. It is never stored, the same way `signed` came in with 4.1. Without it, a bfloat16
   or E5M2 result looks like any other 16 or 8-bit pattern:
   - a Number monitor's FLOAT row reads a bfloat16 sum as binary16;
   - the next float node's Auto format computes in binary16.

   **Recommended: yes.** See [The result's sign, and the format tag](#the-results-sign-and-the-format-tag).
2. **What happens when a tagged value reaches a node set to another format of the same width?**
   For example, a bfloat16 result arrives at an FADD set to binary16. **Recommended: invalid.** The
   dot turns red and there is no result, which is decision 2's rule for widths applied to tags.
   - Reading bfloat16 bits as binary16 is a silent reinterpretation.
   - To reinterpret on purpose, route the value through any integer operation (`UNSIGNED` is the
     plain one). Integer results carry no tag.
3. **Should `FTOI` offer an unsigned result?** C has `(int)f` and `(unsigned)f`, and they clamp to
   different ranges. **Recommended:** an "Unsigned result" option row, stored as `unsigned`.
   Signed is the default, like `(int)f`.
4. **Two readings of decision 6** ("a NaN input propagates quieted"). **Recommended: both as
   written:**
   - `FNEG` and `FABS` flip or clear the sign bit of every pattern, NaNs included. They don't
     quiet a signaling NaN and raise no flag. That is IEEE 754 §5.5.1, and every ISA does it
     (x86 `XORPS`, ARM `FNEG`, RISC-V `FSGNJN`).
   - `FMIN` and `FMAX` are IEEE 754-2019 `minimum` and `maximum`: a NaN input gives a NaN, and
     −0 is below +0. That is how decision 6 reads, and it is what JavaScript's `Math.min`, ARM's
     `FMIN` and WebAssembly's `f64.min` do. The other choice is `minimumNumber`: a NaN input is
     ignored, as in C's `fmin` and RISC-V's `FMIN`.

## The decisions this spec works out (the user, 2026-11-11)

| # | Decision | Where |
| --- | --- | --- |
| 1 | Every format: E4M3, E5M2, binary16, bfloat16, binary32, binary64, binary128, binary256. One implementation: the exact result, rounded once. A format control on each node, defaulting from the input | [Format](#format-and-width), [The core](#where-the-work-goes) |
| 2 | A width that doesn't match the format is invalid: a red dot, no result, never a silent conversion | [Invalid and empty](#invalid-and-empty) |
| 3 | `FADD` `FSUB` `FMUL` `FDIV` `FSQRT` `FMA` `FNEG` `FABS` `FMIN` `FMAX`; `FEQ` `FLT` `FLE` `FUNORD` (1-bit); `ITOF` `FTOI` `FCVT`; in a new "Float" menu | [The operations](#4-the-operations), [The palette](#5-the-palette) |
| 4 | Nearest, ties to even, by default; a per-node rounding row offers toward zero, up and down | [Rounding](#rounding) |
| 5 | `Invalid (NV)`, `Divide by zero (DZ)`, `Overflow (OF)`, `Underflow (UF)`, `Inexact (NX)` as opt-in ports, the `Carry (CY)` design | [Flags](#flags) |
| 6 | NaN inputs propagate quieted with their payload; invalid operations give the positive quiet NaN; −0 and infinities follow IEEE; E4M3 overflow gives its NaN | [NaN, zeros and infinities](#nan-zeros-and-infinities) |
| 7 | `FTOI`: NaN → 0, too large → the integer's limit, and `NV` | [Conversions](#conversions) |
| 8 | The body shows the bits sheet's text rule, with the exact value on hover | [The node body](#6-the-node-body) |

---

## 1. What exists today

**The core** (`src-app/utils/float/`, task 91) works on bit patterns and never on JS numbers:
- `formats.ts`: the eight formats, with their special-value rules;
- `decode.ts`: decoding, `finiteValue`, `nanPayload`;
- `text.ts`: the shortest text and the exact text;
- `parse.ts`: `parseFloatText` and `roundToFormat`;
- `neighbours.ts`: `nextUp` and `nextDown`.

`roundToFormat(negative, num, den, format)` already rounds an exact rational to the nearest float,
ties to even. Two things are missing for operations:
- it has only that one rounding mode;
- it reports overflow as an error, because a typed value that's too large is a mistake. An
  operation has to give ±∞, or the largest value, and raise a flag.

**Typing a float literal is solved.** The Number node's FLOAT row (`nodes/number/number-node.tsx:259`)
takes a typed float and stores its bits in the node's `int`, through `validateFloatNumber` and the
`word` entry (`node-types/number/entry.ts`). The rules:
- the width stays as it is;
- `0.1` is rounded to the nearest float;
- `inf` and `nan` are accepted.

So a sheet gets a binary32 constant from a Number at 32 bits, and no float literal node is needed.
Two limits remain, and both are follow-ups, not part of this spec:
- **The row reads the word's default format only:** E4M3 at 8 bits, IEEE at the other widths. A
  bfloat16 or E5M2 constant is typed as binary32 and converted with `FCVT`.
- **The row is read-only above 128 bits** (`locked={intResolution > 128}`, `number-node.tsx:264`),
  although the core now parses binary256.

**The Number monitor's FLOAT row** reads the same default format: `compactNumberText` picks E4M3
at 8 bits and IEEE otherwise (`src-app/ui/controls/compact-number/shared/utils.ts:292`). It leaves the bits sheet's
`BF16` and `E5M2` formats out (`ui/monitors/number-monitor/number-monitor-rows.ts:42-43`).

**Values are bit patterns.** A value is `{ value, bits, signed }` (`ComputedValue`,
`hooks/use-node-values.ts:13`). A float result needs no new value type: it is a pattern of its
format's width, which is what the plan decided.

---

## 2. Two decisions to make first

### One node kind or two

| | A. New `operation` values (recommended) | B. A new type, `type: "float-operation"` |
| --- | --- | --- |
| Stored | `{ "type": "operation", "operation": "float-add", "format": "binary32" }` | `{ "type": "float-operation", "operation": "add", "format": "binary32" }` |
| 4.1 opens the file | the operation is an unknown subtype, so the node is opaque (D7), kept whole and written back unchanged, with its edges kept | the type is unknown, so the result is the same: opaque, kept whole, edges kept |
| What 4.1 shows | a frame named `operation.float-add` | a frame named `float-operation` |
| What flows out of it in 4.1 | nothing: anything it feeds reads `?` | the same |
| Code | the ids join `NODE_SUBTYPES.operation.known`; float fields go on `OperationNodeV2Schema`; the body is `OperatorNode` with three more option rows | `KNOWN_NODE_TYPES`, a schema arm, `serialize.ts`, `nodes.ts`, a model, a definition, a component and its `.module.scss`, a colour token, a palette group ([NODE_KINDS.md](../NODE_KINDS.md#adding-a-kind): about 15 files) |
| What it reuses | the option column, the flag rows and their anchored dots, the target-width picker (`FTOI`), the role labels, the palette menus, `copyText` | the same pieces copied, or moved out of `OperatorNode` first |

An older build does the same with both: a kind it doesn't know is kept whole and computes nothing.
No choice changes a number an older build computes, which is the property the integer spec was
built on ([What each field costs in an older build](OPERATION.md#what-each-field-costs-in-an-older-build)).

So the choice comes down to code, and **A wins: one kind, new `operation` values.**
- The float operations are operations: ports in, one result out, opt-in flag rows. `OperatorNode`
  already draws all of that.
- `OPERATION.md` made the same call for 34 operations: "one kind holds all of them".
- The ids start with `float-` (`int-to-float` for `ITOF`), so no float operation shares an id with
  an integer one. "A family of their own" (the plan) is kept by the ids and the menu, not by a
  second kind.

The float-only fields are dropped by the reader on every other operation, the way `wrap` is
today ([Format](#9-format)).

### The result's sign, and the format tag

**Sign: a float result is unsigned** (`signed: false`), as the logic gates' results are.
- A float's sign bit is not a two's-complement sign.
- If the result were labelled signed:
  - an integer operation downstream would sign-extend the float pattern when widening it, which
    means nothing;
  - the body's and monitors' signed decimal would show a negative integer for every negative
    float.
- The sign of the number is in the float text (`-1.5`). The pattern stays unsigned, like every
  pattern of bits.

Each result's sign, by kind (only `FTOI`'s integer can be signed):

| Result | `signed` |
| --- | --- |
| `FADD` … `FMAX`, `ITOF`, `FCVT` | `false` (a float pattern) |
| `FEQ`, `FLT`, `FLE`, `FUNORD`, every flag | `false` (1 bit, like the integer compares) |
| `FTOI` | `true` by default, `false` with "Unsigned result" ([Conversions](#conversions)) |

**The format tag (question 1).** A float result is a pattern **in a format**, and at 16 and 8 bits
the width doesn't say which. The tag is a new field on the value, not stored anywhere, the same way
`signed` came in with 4.1 (option C in [Signedness](OPERATION.md#signedness)):

```ts
type ComputedValue = { value: bigint; bits: BitIntResolution; signed: boolean; float?: FloatFormatName } | null;
```

| Who | What it does with `float` |
| --- | --- |
| float operations | set it on every float result: the format of `FADD` … `FMAX`, `ITOF`'s format, `FCVT`'s target |
| a float node's Auto format | follows A's tag; with no tag, A's width ([Format and width](#format-and-width)) |
| the float nodes' validity | an operand tagged with another format than the node's is invalid (question 2) |
| the Number monitor's FLOAT row | reads the tag's format instead of the width's default, so a bfloat16 result reads as bfloat16. The chip says which, as the bits sheet's line labels do: `BF16`, `E5M2` (`E4M3` too, since a tag can say so) |
| `sameValue` (`hooks/sheet-values.ts:106`) | compares it, or a node whose result only changes format, such as `FCVT` from binary16 to bfloat16 on a constant 0, wouldn't re-render |
| integer operations, selectors, composers, converters | ignore it. Their results carry no tag, so any integer operation reads a float as plain bits, which is what bits are. `MUX` passes the picked input through, so it removes the tag (`mux` in `operations.ts`) |
| Number nodes | send no tag; a Number is a pattern, and its FLOAT row reads the width's default |
| the Bits and LED monitors | ignore it. An LED lights on any non-zero pattern, so −0.0 (`0x80000000`) lights; feed it `FEQ` or `FUNORD` to test a float |

Without the tag, a bfloat16 FADD feeding a monitor shows a binary16 reading of the same bits. It
is a confident wrong number that nothing points at, which is the outcome the integer spec's sign
rule was chosen to avoid.

---

## 3. Rules that apply to every float operation

### Ports

| Port id | Kind | Label | Used by |
| --- | --- | --- | --- |
| `input-a` | receiver | `A`, `VALUE` on `FSUB`, `DIVIDEND` on `FDIV` | every operation |
| `input-b` | receiver | `B`, `MINUS` on `FSUB`, `DIVISOR` on `FDIV` | the two-operand operations and `FMA` |
| `input-c` | receiver | `ADDEND` | `FMA` |
| `output` | transmitter | none | every operation |
| `invalid`, `divide-by-zero`, `overflow`, `underflow`, `inexact` | transmitter | none: the option row reads `Invalid (NV)`, `Divide by zero (DZ)`, `Overflow (OF)`, `Underflow (UF)`, `Inexact (NX)` | the operations that raise them, when ticked |

The label rule is the integer one: **a word where the order of the operands matters, letters where
it doesn't.**

| Operation | `input-a` | `input-b` | `input-c` |
| --- | --- | --- | --- |
| `FSUB` | `VALUE` | `MINUS` | |
| `FDIV` | `DIVIDEND` | `DIVISOR` | |
| `FMA` | `A` | `B` | `ADDEND` |
| `FADD`, `FMUL`, `FMIN`, `FMAX`, `FEQ`, `FLT`, `FLE`, `FUNORD` | `A` | `B` | |
| `FSQRT`, `FNEG`, `FABS`, `ITOF`, `FTOI`, `FCVT` | `A` | | |

- `FSUB` and `FDIV` take the labels of `SUB` and `DIV`, so the two families read alike.
- `FMA` is `A × B + ADDEND`. The two factors are symmetric, so they keep letters, but the addend
  is a different role, and a wire crossed between B and C changes the answer.
- `ADDEND` is six characters, shorter than `DIVIDEND` (about 62 px), so it fits the 68 px column
  the word labels already claim ([The labels fit](OPERATION.md#the-labels-fit)).
- `FMA` spreads its three dots as the full adder does (`0.25`, `0.55`, `0.85`).
- The compares read as `A < B`, so they keep letters as `LT` does.

**The flag port ids.** `overflow` is the integer flag's id and keeps its meaning on a float node:
the result does not fit. Only the mark differs, `OF` as decided, after IEEE and RISC-V's `fflags`
(`NV DZ OF UF NX`). The mark comes from the operation's family, not from the id. The four new ids
are new strings in `OPERATION_FLAGS`.

Labels stay English and untranslated, as in [Labels are not
translated](OPERATION.md#labels-are-not-translated). The tooltip is the translatable half.

### Tooltips, per operation

English strings; the keys are in [i18n](#8-i18n).

| Operation | `input-a` | `input-b` | `input-c` | `output` |
| --- | --- | --- | --- | --- |
| `FADD` | First value | Second value | | Sum, rounded |
| `FSUB` | Value to subtract from | Value to subtract | | Difference, rounded |
| `FMUL` | First value | Second value | | Product, rounded |
| `FDIV` | Dividend | Divisor | | Quotient, rounded |
| `FSQRT` | Value | | | Square root, rounded |
| `FMA` | First factor | Second factor | Value added to the product | A × B + ADDEND, rounded once |
| `FNEG`, `FABS` | Value | | | Result |
| `FMIN`, `FMAX` | First value | Second value | | The smaller, The larger |
| `FEQ`, `FLT`, `FLE`, `FUNORD` | Left value | Right value | | 1 or 0 |
| `ITOF` | Integer, read by its own sign | | | The integer as a float, rounded |
| `FTOI` | Value to convert | | | The integer, truncated toward zero and clamped to the width |
| `FCVT` | Value to convert | | | The value in the target format, rounded |

| Flag | Tooltip |
| --- | --- |
| `invalid` | No meaningful result: 0/0, ∞ − ∞, 0 × ∞, the root of a negative number, a signaling NaN, or an integer out of range |
| `divide-by-zero` | A nonzero number divided by zero |
| `overflow` | The rounded result is beyond the largest finite value |
| `underflow` | The result is tiny (below the smallest normal, after rounding) and inexact |
| `inexact` | The result was rounded: it differs from the exact one |

### Format and width

Every float operation reads its float operands in one **format**. `ITOF` writes in it, and `FCVT`
reads in it and writes in a second one, its target.

**Stored:** `format?: FloatFormatName`, one of `e4m3`, `e5m2`, `binary16`, `bfloat16`,
`binary32`, `binary64`, `binary128`, `binary256`. These are the core's names (`formats.ts`).
`create()` writes none, so a new node is on **Auto**.

**Auto** resolves from `input-a`:

| A | Auto is |
| --- | --- |
| tagged (a float result) | the tag's format |
| untagged, 8 bits | E4M3 (the FLOAT default at 8 bits, as in the bits sheet) |
| untagged, 16 bits | binary16 |
| untagged, 32 / 64 / 128 / 256 bits | binary32 / binary64 / binary128 / binary256 |
| untagged, 1, 512 or 1024 bits | none: A's dot is red, "No float format has 1024 bits" |
| no value | unresolved: no result, nothing red |

`ITOF` resolves Auto the same way from its integer's **width**: int32 gives binary32, int64 gives
binary64, as C pairs them. A 1, 512 or 1024-bit integer has no same-width format, so the node has
no result and the control reads "Auto (none for 1024 bits)". A's dot stays calm, because an
integer of any width is a valid input, the way an unset target width is shown in the control
rather than as an error. A tag on A is ignored: a bfloat16 result wired into `ITOF` reads as a
16-bit integer, and Auto gives binary16. For the same reason `ITOF`'s format picker mutes no
format, and a stored format takes an integer of any width.

**The width rule (decision 2).** Every float operand's width must equal the format's width, and
under question 2 its tag (if any) must name the format. A mismatched operand's dot is red and there
is no result. With Auto, A decides the format and B and C must match it. The node never reads a
16-bit value as an 8-bit format or the other way round, and it never converts silently: `FCVT` is
the conversion.

**The control.** It is a Joy `Select` in the option column, with the word `Format` before it, like
the target-width picker (`TargetWidthSelect`). It uses the same row style and size, and the same
picker look.
- **The first entry is `Auto`.** Once resolved it reads `Auto · binary32`, so the node always says
  what it computes in.
- **Then the eight formats**, each with its width in a muted column (`bfloat16   16 bits`).
- **Formats that don't fit A's width** are muted but stay selectable: the user may be about to
  rewire A. Picking one makes the node invalid until the input matches, never a conversion.
- **When A's width changes or A is unwired,** a stored format stays as stored, the way a stored
  `targetBits` does. Auto re-resolves.

### Rounding

**Stored:** `rounding?: "nearest-even" | "toward-zero" | "up" | "down"`. When it is absent, or
`nearest-even`, the node rounds to nearest, ties to even. The writer writes it only when it isn't
`nearest-even`.

| Value | Row text | IEEE 754 name |
| --- | --- | --- |
| absent, `nearest-even` | Nearest, ties to even | roundTiesToEven |
| `toward-zero` | Toward zero | roundTowardZero |
| `up` | Up (toward +∞) | roundTowardPositive |
| `down` | Down (toward −∞) | roundTowardNegative |

The rounding row is a Joy `Select` like the format control, with the word `Rounding` before it. It
appears on the operations that can round: `FADD`, `FSUB`, `FMUL`, `FDIV`, `FSQRT`, `FMA`, `ITOF`
and `FCVT`.
- `FNEG`, `FABS`, `FMIN`, `FMAX` and the compares are exact, so they have no rounding row.
- `FTOI` always truncates toward zero, as decided ("truncating like C"). A rounding row whose
  default differs from every other node's would be a trap; `lrint`-style conversion is in [Not in
  this spec](#not-in-this-spec).

**The rounding rule.** Every rounding operation computes the exact result first, rounds it **once**
to the format in the node's mode, and then applies the format's range:
- **Ties to even.** In nearest mode, a value exactly halfway between two floats takes the one with
  an even significand.
- **Overflow** (the rounded magnitude, as if the exponent were unbounded, beyond the largest finite
  value):

  | Mode | Positive result | Negative result |
  | --- | --- | --- |
  | nearest | +∞ | −∞ |
  | toward zero | +max | −max |
  | up | +∞ | −max |
  | down | +max | −∞ |

  In E4M3, which has no infinity, every "∞" in the table is the NaN of that sign (`S.1111.111`),
  as decided. The "max" cells are 448 in E4M3, exactly as IEEE gives the largest finite value.
- **A nonzero result that rounds to zero** keeps the sign of the exact result: −tiny gives −0.

### Flags

The same design as `Carry (CY)` ([Flags](OPERATION.md#flags)):
- `flags?: string[]` on the node;
- one option row per flag the operation can raise, each with a checkbox;
- each row's text is its port's label: the translated word and the untranslated mark,
  `Inexact (NX)`;
- the dot rides the right edge at the row's height (`positionMode: 'anchor'`);
- a flag that isn't ticked is not a port.

Float operations have no Wrap switch, so their flag rows are always offered, as the shifts' `CY`
row is. A flag is a 1-bit unsigned value. With no result, the flag ports carry nothing.

| Operation | NV | DZ | OF | UF | NX |
| --- | --- | --- | --- | --- | --- |
| `FADD`, `FSUB` | ∞ − ∞, a signaling NaN | | yes | yes | yes |
| `FMUL` | 0 × ∞, a signaling NaN | | yes | yes | yes |
| `FDIV` | 0 / 0, ∞ / ∞, a signaling NaN | finite nonzero / 0 (E4M3 too: its NaN) | yes | yes | yes |
| `FSQRT` | a negative nonzero number (−∞ included), a signaling NaN | | | | yes |
| `FMA` | 0 × ∞ (even when ADDEND is a quiet NaN), ∞ − ∞ in the sum, a signaling NaN | | yes | yes | yes |
| `FNEG`, `FABS` | | | | | |
| `FMIN`, `FMAX` | a signaling NaN | | | | |
| `FEQ`, `FUNORD` | a signaling NaN (quiet compares) | | | | |
| `FLT`, `FLE` | any NaN (signaling compares) | | | | |
| `ITOF` | | | yes (FP8, binary16, and wide integers into binary32, bfloat16 and binary64) | | yes |
| `FTOI` | NaN, ±∞, out of range | | | | yes, in range |
| `FCVT` | a signaling NaN | | yes, narrowing | yes, narrowing | yes, narrowing |

A row is shown only where the operation can raise its flag, so `FSQRT` shows `NV` and `NX` only.

Notes on the table:
- **`FSQRT` can't overflow or underflow in any of the eight formats.** The root of the largest value
  is far below it. The root of the smallest subnormal, 2^((emin − p)/2), is a normal number because
  emin ≤ −p in all eight (binary32: −126 ≤ −23; E4M3: −6 ≤ −3; binary16: −14 ≤ −10).
- **`FMA` raises `NV` for 0 × ∞ even when ADDEND is a quiet NaN.** IEEE leaves that case to the
  implementation; RISC-V requires the flag and ARM raises it. The result is still the ADDEND's NaN,
  under [the propagation rule](#nan-zeros-and-infinities).
- **`FTOI` follows the hardware conversions** (x86 `CVTTSS2SI`, ARM `FCVTZS`, RISC-V `FCVT.W.S`):
  `NX` when the integer differs from the float, and not when `NV` is raised. IEEE's plain
  `convertToInteger` raises no `NX`; its `Exact` variants do.
- **`OF` comes with `NX`,** as IEEE says: an overflowed result is never exact.

**Underflow, exactly.** IEEE 754 lets an implementation detect tininess before or after rounding.
**This spec detects it after rounding.**

> A nonzero result is **tiny** when it, rounded to the format's precision **with an unbounded
> exponent range**, is below the smallest normal magnitude 2^emin. `UF` is raised when the result is
> tiny **and inexact**.

- An exact subnormal result raises nothing: IEEE's default handling raises `UF` only together with
  `NX`.
- After rounding is what x86 does, as Berkeley SoftFloat models it (its `8086` and `8086-SSE`
  specializations), and what RISC-V does (SoftFloat's `RISCV` specialization). ARM detects before
  rounding: its pseudocode tests the exponent before it rounds, and SoftFloat's `ARM-VFPv2`
  specialization says the same.
- The two rules differ only on results just below 2^emin that round up to it. One such case, checked
  in binary32 by the prototype ([Performance](#10-performance)):

  | | |
  | --- | --- |
  | Operands | `(18631 × 2^−75) × (1801 × 2^−76)`, two normal binary32 numbers |
  | Exact product | `(1 − 2^−25) × 2^−126` |
  | Rounded result | `2^−126`, the smallest normal |
  | This spec (after rounding) | `NX`, no `UF` |
  | Before rounding (ARM) | `UF` and `NX` |
- One rule everywhere means the prototype, the tests and the hover can all say the same thing.

### NaN, zeros and infinities

- **A NaN input propagates.** The result is that NaN with its quiet bit set (decision 6), its
  payload kept and its sign kept. A signaling NaN input raises `NV`.
  - In E4M3 and E5M2 there is no quiet bit, so the NaN passes as it is.
  - `FNEG` and `FABS` change the sign bit and nothing else (question 4).
- **When several inputs are NaN,** the result is the first signaling NaN in port order (A, B, then
  ADDEND), and otherwise the first quiet one. That is ARM's rule for two operands. x86 SSE always
  takes the first operand, and RISC-V always gives its canonical NaN; IEEE only requires the
  payload to be one of the inputs'.
- **An invalid operation** (0/0, ∞ − ∞, 0 × ∞, √−x, ∞/∞), with no NaN input, gives **the positive
  quiet NaN with no payload**. That is the core's `canonicalNaN`, the NaN that typing `nan` gives:
  - `0x7FC00000` in binary32: ARM's and RISC-V's default NaN (x86's is the negative one,
    `0xFFC00000`);
  - E4M3's `0x7F`;
  - E5M2's `0x7E`.
- **Infinities** follow IEEE:
  - ∞ ± finite = ∞;
  - ∞ × nonzero = ∞;
  - finite / ∞ = ±0;
  - nonzero / 0 = ±∞, with `DZ` (E4M3: its NaN of that sign, with `DZ`; see below);
  - √+∞ = +∞.
- **−0:**
  - `FMUL` and `FDIV` take the exclusive-or of the signs, zeros included;
  - √−0 is −0, not invalid;
  - `FEQ` says −0 equals +0;
  - `FMIN` and `FMAX` order −0 below +0.
- **The sign of an exact zero sum** (IEEE 754 §6.3). It applies to `FADD`, `FSUB` (as A + (−B)),
  and `FMA` (to the exact A × B + ADDEND, where the product's sign is the exclusive-or even when it
  is zero):

  | Exact sum | nearest, toward zero, up | down |
  | --- | --- | --- |
  | x + (−x), x ≠ 0 | +0 | −0 |
  | (+0) + (−0) | +0 | −0 |
  | (+0) + (+0) | +0 | +0 |
  | (−0) + (−0) | −0 | −0 |

- **E4M3 overflow** gives its NaN under nearest, and under the directed modes wherever IEEE would
  give ∞ ([Rounding](#rounding)).
  - **What OCP says about saturation.** The OCP 8-bit floating point specification (OFP8, rev. 1.0)
    defines conversion to FP8 in two modes:
    - saturating: out-of-range values become the largest finite value;
    - non-saturating: E4M3 overflow is NaN, E5M2 overflow is ∞.
  - **OCP's own wording wasn't read for this draft.** The spec's PDF uses embedded encoded fonts
    and its text didn't extract. The two modes are as ONNX's float8 notes and NVIDIA's CUDA FP8
    API (`__NV_NOSAT`, `__NV_SATFINITE`) give them, and RISC-V's Zvfofp8min extension has separate
    saturating instructions.
  - **This spec takes the non-saturating mode, as decided,** because it is the IEEE behaviour with
    NaN standing in for E4M3's missing infinity. The `max` cells of the directed modes are where it
    "saturates". A per-node saturate option is in [Not in this spec](#not-in-this-spec).
- **E4M3 has no infinity: its NaN stands in wherever IEEE would give ±∞, with the flags IEEE would
  raise** (the user, 2026-11-11, task 93). The NaN has the sign the infinity would have
  (`0x7F` or `0xFF`). Besides overflow above, this decides:
  - `FDIV` of a nonzero E4M3 number by zero: the NaN of the quotient's sign, with `DZ` (IEEE: ±∞
    with `DZ`);
  - `FCVT` of ±∞ into E4M3, from any format that has one: the NaN of that sign, in every rounding
    mode, with no flag (IEEE converts an infinity exactly, in every mode).

  The other E4M3 operations can't produce an infinity: their inputs have none, and overflow is
  covered above.
- **The 8-bit formats have no signaling NaN,** so a NaN input to an E4M3 or E5M2 operation never
  raises `NV`. Only an invalid operation does, giving `0x7F` or `0x7E`.

### Invalid and empty

| Situation | What happens |
| --- | --- |
| A required input is unconnected | no result, body `?`, dot not red (as for integers) |
| A float operand whose width isn't the format's | that dot is red, no result. Tooltip: "A 16-bit value; binary32 is 32 bits" |
| A float operand tagged with another format (question 2) | that dot is red, no result. Tooltip: "This value is bfloat16; the node reads binary16" |
| Auto, and A has no same-width format (1, 512, 1024 bits) | A's dot is red, no result: "No float format has 1024 bits" |
| `ITOF` on Auto with a 1, 512 or 1024-bit integer | no result, nothing red; the control reads "Auto (none for 1024 bits)" |
| `FCVT` without `targetFormat`, `FTOI` without `targetBits` | no result, nothing red; the control shows the field unset, nothing is guessed (as `targetBits` today) |
| 0/0, ∞ − ∞, √−1, x/0, overflow, a NaN input | **valid**: IEEE gives each one an answer (a NaN, ±∞, the largest value), and the flags say what happened |
| `FTOI` of NaN, ±∞ or an out-of-range value | **valid**: 0 or the clamped limit, and `NV` (decision 7) |
| An operation id, `format`, `targetFormat` or `rounding` this build doesn't know | the node is opaque (D7), kept whole, see [Format](#9-format) |

The integer rule "a node is invalid when the operation has no answer" holds. The difference is
that IEEE arithmetic has an answer for everything. `FDIV` by zero is ±∞ with `DZ`, not a red dot,
where integer `DIV` by zero is invalid. Only a **wrong input** (a wrong width, a wrong tag, no
format) is invalid.

### Where the work goes

**The core** gains the arithmetic, beside the parsing and printing it already has, in
`src-app/utils/float/`:
- `round.ts`: `roundScaled(negative, num, den, exponent2, format, mode)`. It rounds
  `num / den × 2^exponent2` once and returns the pattern and the five flags. The exponent stays a
  separate number, so no BigInt is ever wider than the significands plus a few bits (see
  [Performance](#10-performance)). `roundToFormat` stays, for typing.
- `arith.ts`: `fadd`, `fsub`, `fmul`, `fdiv`, `fsqrt`, `ffma`, `fneg`, `fabs`, `fmin`, `fmax`,
  `fcompare`, `itof`, `ftoi`, `fcvt`. Each is a pure function of patterns, a format and a mode, and
  returns `{ pattern, flags }`. The NaN rules live here once.

**The calculator** uses them through `operations.ts`, the same table of pure functions as the
integer operations. The float parts sit in two files of their own in `node-types/operation/`,
because `operations.ts` and `model.ts` were already about 1,000 and 750 lines:
- `float-operations.ts`: the 17 operations as pure functions over the core, their raisable flags,
  which ones have a rounding row, and their operand ports; `operations.ts`'s table calls them;
- `float-format.ts`: Auto and its resolution, and the invalid rules (width, tag, no format) with
  their tooltips.

`model.ts` keeps the ports, the tooltips and the copy text. The red dots' tooltips depend on the
values arriving, which `ports(node)` doesn't have, so the kind's `invalidReason` takes them from
`floatInvalidDescriptions`.

---

## 4. The operations

All are stored as `operation` values. "Width" is the result's.

### Arithmetic

| Id | Label | Ports | Result | Width | Rounding row |
| --- | --- | --- | --- | --- | --- |
| `float-add` | `FADD` | A, B, out, flags | A + B | format | yes |
| `float-sub` | `FSUB` | VALUE, MINUS, out, flags | A − B | format | yes |
| `float-mul` | `FMUL` | A, B, out, flags | A × B | format | yes |
| `float-div` | `FDIV` | DIVIDEND, DIVISOR, out, flags | A ÷ B | format | yes |
| `float-sqrt` | `FSQRT` | A, out, flags | √A | format | yes |
| `float-fma` | `FMA` | A, B, ADDEND, out, flags | A × B + ADDEND, one rounding | format | yes |
| `float-negate` | `FNEG` | A, out | A with its sign bit flipped | format | no |
| `float-absolute` | `FABS` | A, out | A with its sign bit cleared | format | no |
| `float-min` | `FMIN` | A, B, out, NV | IEEE 754-2019 `minimum` | format | no |
| `float-max` | `FMAX` | A, B, out, NV | IEEE 754-2019 `maximum` | format | no |

- **`FMA`** is the reason "exact, then round once" matters: `A × B + C` through `FMUL` and `FADD`
  rounds twice and can differ in the last bit.
- **`FMIN` and `FMAX`** follow question 4: a NaN input gives the propagated NaN, and −0 < +0. Since
  −0 and +0 are ordered, two equal operands are the same pattern, so there is no tie to break.
- **`FNEG` and `FABS`** are bit operations on the pattern: no rounding, no flags, and NaNs are not
  quieted (question 4). So `FSUB` is not quite `FADD` of `FNEG`: with a signaling NaN at B, `FSUB`
  quiets it and raises `NV`, where `FNEG` passes it on still signaling.

### Compare

All four compare **values**, as the integer compares do, and send a 1-bit unsigned result. Both
operands are in the node's format (the width rule), so nothing is converted.

| Id | Label | Ports | 1 when | NaN gives | NV on |
| --- | --- | --- | --- | --- | --- |
| `float-equals` | `FEQ` | A, B, out, NV | A = B (−0 = +0) | 0 | a signaling NaN |
| `float-less-than` | `FLT` | A, B, out, NV | A < B | 0 | any NaN |
| `float-less-or-equal` | `FLE` | A, B, out, NV | A ≤ B | 0 | any NaN |
| `float-unordered` | `FUNORD` | A, B, out, NV | either is NaN | 1 | a signaling NaN |

- These are IEEE's `compareQuietEqual`, `compareSignalingLess`, `compareSignalingLessEqual` and
  `compareQuietUnordered`, the same split as RISC-V's `FEQ`/`FLT`/`FLE` and C's `==`, `<`, `<=`
  and `isunordered`.
- There is no greater-than: swap A and B, as for the integers.
- For any pair, exactly one of `FLT(A,B)`, `FEQ(A,B)`, `FLT(B,A)` and `FUNORD(A,B)` is 1, and
  `FLE` is `FLT or FEQ`. The tests assert this, the float form of the integer trichotomy.

### Conversions

| Id | Label | Ports | Result | Width | Rounding row |
| --- | --- | --- | --- | --- | --- |
| `int-to-float` | `ITOF` | A, out, OF, NX | A's integer value, rounded to `format` | `format` | yes |
| `float-to-int` | `FTOI` | A, out, NV, NX | A truncated toward zero, clamped | `targetBits` | no |
| `float-convert` | `FCVT` | A, out, NV, OF, UF, NX | A rounded to `targetFormat` | `targetFormat` | yes |

**`ITOF`** reads A by its own sign: the integer a signed operand stands for (`operandValue` in
`operations.ts`), or the unsigned value.
- Zero gives +0.
- `format` is the result's format, on Auto by A's width ([Format and width](#format-and-width)).
- `ITOF` can't underflow (the smallest nonzero integer is 1), so it has no `UF` row.
- It overflows when the integer rounds beyond the format's largest value: FP8 and binary16 from
  small integers, and binary32, bfloat16 and binary64 from wide ones. Under nearest, the
  thresholds are the halfway points above the largest value:
  - E4M3 beyond 464 (448 is the largest value; the result is its NaN);
  - E5M2 from 61440 (57344 is the largest);
  - binary16 from 65520 (65504 is the largest);
  - binary32 from 2^128 − 2^103, and bfloat16 from 2^128 − 2^119, which only an integer of 128
    bits or more can hold;
  - binary64 from 2^1024 − 2^970, which only a 1024-bit unsigned integer can hold (2^1024 − 1
    overflows).

**`FTOI`** (decision 7) reads A in `format` and writes an integer of `targetBits` bits: the stored
field and the picker of `TRUNC`, 8 to 1024, created at 32.

| A | Result | Flags |
| --- | --- | --- |
| NaN (either sign) | 0 | NV |
| +∞, or ≥ the largest integer + 1 | the largest integer | NV |
| −∞, or ≤ the smallest integer − 1 | the smallest integer (0 when unsigned) | NV |
| −1 < A < 0, unsigned | 0 (truncation gives 0, which is in range) | NX |
| finite, in range after truncation | the truncated integer | NX when a fraction was dropped |
| ±0 | 0 | none |

- **The range.** Signed (the default) is −2^(w−1) … 2^(w−1) − 1. With "Unsigned result" (stored
  `unsigned: true`, question 3) it is 0 … 2^w − 1, and the result is labelled unsigned.
- **The same answer elsewhere.** Rust's `as`, Java's `(int)`, ARM's `FCVTZS`/`FCVTZU` and
  WebAssembly's `trunc_sat` give the same result.
- **Where hardware differs:**
  - x86 gives `0x80000000` ("integer indefinite") for every invalid case;
  - RISC-V gives the largest integer for NaN.
- **Out of range is decided before shifting.** A binary256 value near 2^262143 is clamped from its
  exponent before any shift, the way [Amounts](OPERATION.md#amounts) clamps a shift. Building
  a 2^262143 BigInt first would cost needless memory and time (32 KiB and a few microseconds per
  value in Node 26, more once anything prints or measures it) for a result the exponent already
  decides.

**`FCVT`** reads A in `format` (Auto by default) and writes in `targetFormat`. That is a stored
field, required for a value, and never defaulted by a reader, as `targetBits` is. `create()` writes
`binary64`: C's float-to-double promotion, and a conversion that shows something (`0.1` typed as
binary32 reads `0.10000000149011612 ≈` in binary64, and its hover reads the exact
`0.100000001490116119384765625`).
- **Widening** (every value of the source exists in the target, such as binary16 to binary32 or
  bfloat16 to binary32) is exact. It raises nothing but `NV` for a signaling NaN.
- **Narrowing** rounds in the node's mode and raises `OF`, `UF` and `NX` as an arithmetic result
  would. Overflow into E4M3 gives its NaN, and into E5M2 gives ∞, both under nearest (the
  non-saturating mode).
- **A NaN between two IEEE formats** (bfloat16 counts) keeps its sign and the top bits of its
  payload. Narrowing drops the low payload bits and widening pads with zeros, as x86 and ARM do.
  The quiet bit is set, so the result is a NaN even when the kept payload is zero.
- **A NaN to or from E4M3 or E5M2** gives the target's canonical NaN (`canonicalNaN`) with the sign
  kept. FP8 NaNs carry no payload worth keeping, and E4M3 has only one per sign.
- **±∞** converts exactly, with no flag, in every mode. Into E4M3, which has no infinity, it gives
  the NaN of that sign, still with no flag ([NaN, zeros and infinities](#nan-zeros-and-infinities)).
- **`format` equal to `targetFormat`** passes the value through unchanged, except that it quiets
  (and flags) a signaling NaN.

---

## 5. The palette

**Now:** Float is the last group of the operations sidebar, with the entries, the order and the two
dividers below ([Palette](../NODE_KINDS.md#palette-palette)). The menu on the toolbar, which the rest
of this section decides and measures, is gone.

**A sixth menu, `Float`, on bar 1, after `Width`.** It fits.

Measured in Chrome Beta against the dev build (a second dev server, a new calculator sheet, zoom
100%, `docs/local/tasks/92-spec-float-operations/palette.mjs`). A clone of the `Width` button
labelled `Float` stood in for the new menu:

| | today | with `Float` |
| --- | --- | --- |
| Bar 0 | 701.2 px (8 buttons) | 701.2 px |
| Bar 1 | 334.5 px (5 menus) | **396.2 px** (+61.6: a 58.6 px button and the gap) |
| 1884 px viewport | one row, ending at 1571 px | one row, ending at about 1633 px |
| 1440 px viewport | two rows: bar 0, bar 1 and the view controls on the first; Export and the zoom chip on the second | two rows: the view controls move down beside Export |
| 1070 px viewport | two rows: bar 0 alone on the first, everything else on the second (ending at 858 px) | two rows, the second ending at about 920 px |

`OPERATION.md` kept the five menus on bar 1 because **bar 0** is the row with no room. That still
holds:
- bar 0 alone is 701 px;
- bar 1 is the row with space, and a sixth menu adds no row at 1884, 1440 or 1070 px.

The arithmetic from these measurements:
- the single-row toolbar needs about 62 px more viewport than today;
- a third row starts about 62 px earlier than today, near 930 px instead of near 870 px.

A separate float bar would add a row at every width, and moving floats into `Math` would mix the
families the plan keeps apart.

```
bar 1:   ( Logic v )( Math v )( Bits v )( Compare v )( Width v )( Float v )

  ( Float ) opens, 17 entries in three groups
  +====================================+
  | FADD     Add                       |
  | FSUB     Subtract                  |
  | FMUL     Multiply                  |
  | FDIV     Divide                    |
  | FSQRT    Square root               |
  | FMA      Fused multiply-add        |
  | FNEG     Negate                    |
  | FABS     Absolute                  |
  | FMIN     Minimum                   |
  | FMAX     Maximum                   |
  |------------------------------------|
  | FEQ      Equals                    |
  | FLT      Less than                 |
  | FLE      At most                   |
  | FUNORD   Unordered                 |
  |------------------------------------|
  | ITOF     From integer              |
  | FTOI     To integer                |
  | FCVT     Convert format            |
  +====================================+
```

- One `PaletteGroup`, `operation-float`, with the menu label `Float`.
- The two dividers use `dividerBefore`, which the Logic menu already uses before its composites.
- Entries show the mnemonic in a chip and the name, as `Math` does: no float operation has a gate
  icon.
- The button colour is the operations' colour: it is the same kind.

---

## 6. The node body

The body is `OperatorNode`'s, with three new option rows (format, rounding, target format) and the
float result display. Sketches follow the integer spec's conventions: a word after an `o` is that
dot's label, and flag dots carry no mark.

```
  FADD, binary32, two flags ticked       FMA, three inputs
  +==================================+   +==================================+
  |FADD                              |   |FMA                               |
  |                                  |   |                                  |
  | o  A                             |   | o  A                             |
  |                ( 0.3 ≈ )o        |   | o  B          ( 7.0 )o           |
  | o  B         FLOAT 32            |   | o  ADDEND    FLOAT 64            |
  |          Format [Auto · binary32]|   |          Format [Auto · binary64]|
  | Rounding [Nearest, ties to even] |   | Rounding [Nearest, ties to even] |
  |  [ ] Invalid (NV) ------------o  |   |  [ ] Invalid (NV) ------------o  |
  |  [x] Overflow (OF) -----------o  |   |  [ ] Overflow (OF) -----------o  |
  |  [ ] Underflow (UF) ----------o  |   |  [ ] Underflow (UF) ----------o  |
  |  [x] Inexact (NX) ------------o  |   |  [ ] Inexact (NX) ------------o  |
  +==================================+   +==================================+
  0.1 + 0.2 in binary32 is 0.3 with ≈:   ADDEND is a role, A and B are
  the shortest text, not the exact       letters; the dots spread like the
  value; the hover shows it              full adder's

  FDIV on a wrong width                  FTOI, a target width
  +==================================+   +==================================+
  |FDIV                              |   |FTOI                              |
  |                                  |   |                                  |
  | o  DIVIDEND                      |   | o  A           ( -3 )o           |
  | x  DIVISOR      ( ? )o           |   |              32 BIT SIGNED       |
  |          Format [Auto · binary32]|   |          Format [Auto · binary64]|
  |  DIVISOR is red: "A 64-bit       |   |                       To [ 32 ]  |
  |  value; binary32 is 32 bits"     |   |  [ ] Unsigned result             |
  |  ... flag rows as FADD, plus DZ  |   |  [ ] Invalid (NV) ------------o  |
  +==================================+   |  [ ] Inexact (NX) ------------o  |
                                         +==================================+
                                         -3.7 truncates to -3; no rounding row

  FCVT, binary32 to bfloat16             FLT, a 1-bit result
  +==================================+   +==================================+
  |FCVT                              |   |FLT                               |
  |                                  |   |                                  |
  | o  A           ( 0.1 ≈ )o        |   | o  A                             |
  |                    BF16          |   | o  B          ( 1 )o             |
  |          Format [Auto · binary32]|   |             1 BIT                |
  |                 To [ bfloat16 ]  |   |          Format [Auto · binary64]|
  | Rounding [Nearest, ties to even] |   |  [ ] Invalid (NV) ------------o  |
  |  [ ] Overflow (OF) / UF / NX ... |   +==================================+
  +==================================+   no rounding row: comparing is exact
```

- **The result** of a float result is `CompactNumberView` in float mode, centred as on every node.
  It shows the bits sheet's text rule, through the core's `floatText` (task 91 fix 1):
  - the exact decimal when it has no more significant digits than the format needs, or is a
    whole number (which keeps `.0`);
  - otherwise the shortest text that reads back to the same bits, with the bits sheet's muted `≈`
    after it;
  - `-0.0`, `Infinity`, `-Infinity` and `NaN` for the specials.
- **The hover** on the value shows the exact decimal (`exactText`, cut at the bits sheet's 800
  digits with its cut mark) and, for a subnormal or a NaN, the bits sheet's class tag (`subnormal`,
  `qNaN`, `sNaN`).
  - This is the bits sheet's element at its size, reused, not new text.
  - `CompactNumberView` read floats in the width's default format (`utils.ts:292`). It gains a
    `floatFormat` input so it can read bfloat16 and E5M2, and an opt-in `floatHints` that turns on
    the `≈` and the hover. The operations' body sets both; the Number monitor's FLOAT row sets only
    `floatFormat` from the tag, so it reads the right format and otherwise looks as before.
- **The chip** under the value names the format: `FLOAT 16`, `FLOAT 32`, `FLOAT 64`, `FLOAT 128` or
  `FLOAT 256` for IEEE binary formats (today's FLOAT chip), and `BF16`, `E4M3`, `E5M2` for the
  others. A float shows no sign chip, as today's FLOAT rows don't.
- **Compares** show `1` or `0` with the `1 BIT` chip, as `LT` does. **`FTOI`** shows its integer
  with its width and sign.
- **The option rows**, top to bottom, all at the normal size of the node's controls:
  - `Format` (every float operation);
  - `To` (the target: `FCVT`'s format picker, `FTOI`'s width picker);
  - `Unsigned result` (`FTOI`);
  - `Rounding` (the eight rounding operations);
  - one row per flag the operation can raise.

  Each flag row's dot is anchored to it, and the node grows in height to hold the rows, as `ADD`
  does in Wrap mode.
- **Size.** The minimum stays `360 × 146` (`node-types/operation/definition.ts`).
  - The word labels claim the first 68 px, as today.
  - `FDIV` and `FCVT` are the tallest: `FDIV` has two pickers and five flag rows, `FCVT` three
    pickers and four flag rows. T2 and T3 measured them in the browser at 100% beside an integer
    `ADD` in Wrap mode (215.5 px tall): `FDIV` about 342 px, `FCVT` 363.5 px. A picker row is
    taller than a flag row, so `FCVT` is the taller one.
  - A node with the Rounding row is about 394 px wide; the others keep 360 px.
  - binary256's longest text wraps to three lines at the 0.9 rem floor, as a 256-bit Number's
    does.
- **No value:** `?`, as today.

## 7. More menu, copy text, export

`operationCopyText` gains the float case:

```
Value: 0.3
Overflow: 0
Inexact: 1
```

- **The value line** is the text the body shows, without the `≈`, the way part 1's input copies
  what it shows. The shortest text reads back to the same bits, so the line names the value
  exactly.
- **`FTOI`** copies its integer, and the compares copy `1` or `0`.
- **One line per ticked flag,** with the flag's English word as the integer flags have it:
  `Invalid`, `Divide by zero`, `Overflow`, `Underflow`, `Inexact`.

Export draws the node as it is mounted, so it follows. The hover is not exported. Two cells of the
`operation` row in `EXPORT.md`'s table (`EXPORT.md:304`) gain a sentence each:

| Cell | Today | Added |
| --- | --- | --- |
| the sign | "the result's own sign, as on screen: `SUB` of 84 and 200 exports `-116`, `8 BIT \| SIGNED`" | "a float result exports its text as on screen, with the muted `≈` when shown, and its format chip (`FLOAT 32`, `BF16`), with no sign chip" |
| the last (title, labels, option rows) | "… the option rows are settings that decide the value and export as read-only state (task 78) …" | "the float rows too: `Format Auto · binary32`, `Rounding Nearest, ties to even`, `To binary64` with their chevrons, `Unsigned result` with its check box, and the flag rows `Invalid (NV)` … `Inexact (NX)` with their dots" |

## 8. i18n

New keys in `src-app/i18n/languages/en/tools/words.ts`, beside the integer ones. The label and name
keys are by stored id, so `operationLabelKey` and `operationNameKey` cover the new ids unchanged.

```ts
operations: {
  // ... the integer operations, unchanged
  // float (FLOAT_OPERATION.md)
  'float-add': 'FADD', 'float-sub': 'FSUB', 'float-mul': 'FMUL', 'float-div': 'FDIV',
  'float-sqrt': 'FSQRT', 'float-fma': 'FMA', 'float-negate': 'FNEG', 'float-absolute': 'FABS',
  'float-min': 'FMIN', 'float-max': 'FMAX',
  'float-equals': 'FEQ', 'float-less-than': 'FLT', 'float-less-or-equal': 'FLE',
  'float-unordered': 'FUNORD',
  'int-to-float': 'ITOF', 'float-to-int': 'FTOI', 'float-convert': 'FCVT',
},
operationNames: {
  // ...
  'float-add': 'Add', 'float-sub': 'Subtract', 'float-mul': 'Multiply', 'float-div': 'Divide',
  'float-sqrt': 'Square root', 'float-fma': 'Fused multiply-add', 'float-negate': 'Negate',
  'float-absolute': 'Absolute', 'float-min': 'Minimum', 'float-max': 'Maximum',
  'float-equals': 'Equals', 'float-less-than': 'Less than', 'float-less-or-equal': 'At most',
  'float-unordered': 'Unordered',
  'int-to-float': 'From integer', 'float-to-int': 'To integer', 'float-convert': 'Convert format',
},
```

| Key | English |
| --- | --- |
| `tools.words.nodes.operationsMenu.float` | `Float` |
| `tools.words.nodes.operationFlag.invalid` / `.divideByZero` / `.underflow` / `.inexact` | `Invalid` / `Divide by zero` / `Underflow` / `Inexact`. The node appends the mark, `Invalid (NV)`; `overflow` already reads `Overflow`, and the float node appends `(OF)` |
| `tools.words.nodes.floatFormat` | `Format`: the word before the format picker, and its accessible name |
| `tools.words.nodes.floatFormatAuto` | `Auto` |
| `tools.words.nodes.floatFormatAutoResolved` | `Auto · {{format}}` |
| `tools.words.nodes.floatFormatAutoNone` | `Auto (none for {{bits}} bits)` |
| `tools.words.nodes.floatFormatOption` | `{{bits}} bits`: the muted column beside each format's name (the names aren't translated) |
| `tools.words.nodes.floatTargetFormat` | `To`: the word before `FCVT`'s target picker (the same word as the target width's) |
| `tools.words.nodes.floatTargetFormatUnset` | `Unset` |
| `tools.words.nodes.floatRounding` | `Rounding` |
| `tools.words.nodes.floatRoundingMode.nearestEven` / `.towardZero` / `.up` / `.down` | `Nearest, ties to even` / `Toward zero` / `Up (toward +∞)` / `Down (toward −∞)` |
| `tools.words.nodes.floatUnsigned` | `Unsigned result` |
| `tools.words.nodes.operationInvalid.formatWidth` | `A {{bits}}-bit value; {{format}} is {{formatBits}} bits` |
| `tools.words.nodes.operationInvalid.formatTag` | `This value is {{tag}}; the node reads {{format}}` |
| `tools.words.nodes.operationInvalid.noFormat` | `No float format has {{bits}} bits` |

**Port tooltips** go under `tools.words.nodes.operationPort`. These keys are reused: `firstValue`,
`secondValue`, `minuend`, `subtrahend`, `dividend`, `divisor`, `value`, `result`, `theSmaller`,
`theLarger`, `leftValue`, `rightValue`, `oneOrZero`.

These keys are new:

| Key | English |
| --- | --- |
| `floatSum` | `Sum, rounded` |
| `floatDifference` | `Difference, rounded` |
| `floatProduct` | `Product, rounded` |
| `floatQuotient` | `Quotient, rounded` |
| `squareRoot` | `Square root, rounded` |
| `firstFactor` | `First factor` |
| `secondFactor` | `Second factor` |
| `addend` | `Value added to the product` |
| `fusedResult` | `A × B + ADDEND, rounded once` |
| `integerToConvert` | `Integer, read by its own sign` |
| `floatOfInteger` | `The integer as a float, rounded` |
| `valueToConvert` | `Value to convert` |
| `truncatedInteger` | `The integer, truncated toward zero and clamped to the width` |
| `inTargetFormat` | `The value in the target format, rounded` |
| `floatInvalid` | the `invalid` flag's tooltip in [Tooltips](#tooltips-per-operation) |
| `floatDivideByZero` | the `divide-by-zero` flag's tooltip |
| `floatOverflow` | the `overflow` flag's tooltip |
| `floatUnderflow` | the `underflow` flag's tooltip |
| `floatInexact` | the `inexact` flag's tooltip |

The integer `quotient` key ("a whole number: the fraction is dropped") is wrong for `FDIV`, which
is why `floatQuotient` exists.

Port labels (`VALUE`, `MINUS`, `DIVIDEND`, `DIVISOR`, `ADDEND`) and flag marks (`NV`, `DZ`, `OF`,
`UF`, `NX`) stay raw English strings. Format names (`binary32`, `bfloat16`, `E4M3`) are names, not
words, and are not translated.

## 9. Format

One node kind, more values of the stored `operation` field, four new optional fields and four new
`flags` entries:

```jsonc
{ "id": "n1", "type": "operation", "operation": "float-add", "x": 0, "y": 0 },
{ "id": "n2", "type": "operation", "operation": "float-div", "format": "bfloat16", "rounding": "toward-zero",
  "flags": ["divide-by-zero", "inexact"] },
{ "id": "n3", "type": "operation", "operation": "float-convert", "targetFormat": "binary64" },
{ "id": "n4", "type": "operation", "operation": "float-to-int", "targetBits": 64, "unsigned": true }
```

**The schema.**
- `OperationNodeV2Schema` gains:
  - `format: optional(string())`;
  - `targetFormat: optional(string())`;
  - `rounding: optional(string())`;
  - `unsigned: optional(boolean())`.
- `NODE_SUBTYPES.operation.known` gains the 17 ids.
- `OPERATION_FLAGS` gains `invalid`, `divide-by-zero`, `underflow` and `inexact`.

**What the reader keeps and drops.**
- `format` is read on the 17 float ids and dropped on every other operation.
- `rounding` is read on the eight rounding ids, `targetFormat` on `float-convert`, and `unsigned`
  on `float-to-int`. Each is dropped elsewhere, as `wrap` is today.
- `targetBits` keeps its rules and also applies to `float-to-int`.

**The writer** writes `format` only when not on Auto, `rounding` only when not `nearest-even`, and
`unsigned` only when true. `create()` writes `targetFormat: "binary64"` on `FCVT` and
`targetBits: 32` on `FTOI`.

**Unknown values make the node opaque, not the document invalid.** A later build may add a format
(FP6, FP4, `binary80`) or a rounding mode (ties away from zero). If this build dropped such a field,
the node would compute something else. Under Auto, `binary80` would become "whatever A's width
says", a different number with nothing on screen, which is the drift the integer spec rules out.
So `hasUnknownKind` gains one check: a node of a known float operation whose `format`,
`targetFormat` or `rounding` holds a **string** this build doesn't know is opaque (D7), kept whole
and written back unchanged. A value that isn't a string refuses the document, as any invalid field
does. In code, this is a small table beside `NODE_SUBTYPES` (`FLOAT_FORMAT_NAMES`,
`FLOAT_ROUNDINGS`) that `hasUnknownKind` reads for the float ids.

### Ready to paste into `DOCUMENT_V2.md`

In the node table, the `operation` row's fields become:

> | `operation` | `operation`, `inputCount?`, `amount?`, `targetBits?`, `flags?`, `wrap?`, `format?`,
> `targetFormat?`, `rounding?`, `unsigned?` | … (the existing text, then:) The float operations
> (`float-add` … `float-convert`, see [Float Operation Nodes](../sheets/calculator/nodes/FLOAT_OPERATION.md))
> add four fields. `format` is the float format the node reads its operands in (and `int-to-float`
> writes in): `e4m3`, `e5m2`, `binary16`, `bfloat16`, `binary32`, `binary64`, `binary128` or
> `binary256`; absent means Auto, the format of the value at `input-a`. `targetFormat` is the format
> `float-convert` writes, from the same list; a node without it has no value, and a reader never
> supplies a default. `rounding` is `nearest-even` (the meaning when absent; never written),
> `toward-zero`, `up` or `down`, on the rounding operations. `unsigned: true` makes `float-to-int`'s
> integer unsigned; absent or false means signed. `targetBits` also sets `float-to-int`'s width. A
> reader drops each field on operations it does not apply to. A `format`, `targetFormat` or
> `rounding` that is a string this reader does not know makes the node opaque (D7), as an unknown
> operation does; one that is not a string refuses the document. `flags` may also hold `invalid`,
> `divide-by-zero`, `underflow` and `inexact`, in that order after `carry`, `borrow`, `overflow`.

In the known-subtypes table, the `operation` row gains `float-add`, `float-sub`, `float-mul`,
`float-div`, `float-sqrt`, `float-fma`, `float-negate`, `float-absolute`, `float-min`, `float-max`,
`float-equals`, `float-less-than`, `float-less-or-equal`, `float-unordered`, `int-to-float`,
`float-to-int`, `float-convert`. Under it, one paragraph:

> The float operations are new in the build that adds them (4.2.0, together with the bits sheet floats): a build that does not know
> them keeps the node opaque (D7). A known float operation whose `format`, `targetFormat` or
> `rounding` is a string the reader does not know is kept opaque the same way, because dropping it
> would change the number the node computes. Their flag ports `invalid`, `divide-by-zero`,
> `underflow` and `inexact` are ordinary port ids; edges naming them are kept by every build.

### What each field costs in an older build

| Field | 4.1 | Effect |
| --- | --- | --- |
| a float `operation` id | unknown subtype: opaque, kept whole, edges kept, drawn as the frame `operation.float-add` | visible, nothing computed, nothing silently wrong. Whatever it feeds reads `?` |
| `format`, `targetFormat`, `rounding`, `unsigned` | never read: they ride only on float ids, which are opaque | no drift possible |
| the new `flags` entries | never read, for the same reason | none |
| `targetBits` on `float-to-int` | never read | none |
| `ComputedValue.float` | not in the file | none |

No field in this spec rides on an operation id an older build understands, so no older build can
compute a different number from a newer file. That is the same guarantee [the integer
spec](OPERATION.md#what-each-field-costs-in-an-older-build) makes, with nothing to trace this time.
Option B (a new type) gives the same guarantee and a less specific frame name.

No `DOCUMENT_V2.md` decision (D1 to D13) changes. `hasUnknownKind` gains the value check above,
which is D7 applied to node data that decides the computation.

## 10. Performance

The question was the cost of BigInt `FDIV`, `FSQRT` and `FMA` at binary256. It was measured with a
throwaway prototype of exactly the design above (exact result, one rounding, the exponent kept
apart): `docs/local/tasks/92-spec-float-operations/bench.mjs`, output in `bench-output.md`.
- Environment: this PC, an Intel Xeon w7-3465X with 256 GB, Node v26.12.1 x64, the repo's core
  for the reference rounding and the text.
- 20,000 random normal operands per row, exponents within ±2000 (±bias − 10 for the narrow
  formats), seeded.

**First, the prototype is right.** For nearest, ties to even:
- **0 mismatches against JavaScript** in 20,000 binary64 and 20,000 binary32 cases each of
  `FADD`, `FSUB`, `FMUL`, `FDIV` and `FSQRT`:
  - binary64 is checked against JS arithmetic and `Math.sqrt`;
  - binary32 against `Math.fround` of the binary64 result;
  - the cases mix random patterns of every class with near-by normals.
- **0 of 5,000** for binary64 `FMA` and binary256 `FDIV` against the core's own `roundToFormat` of
  the exact rational.
- The underflow example rounds as described.

**Per operation, in µs:**

| Format | FADD | FMUL | FDIV | FSQRT | FMA |
| --- | --- | --- | --- | --- | --- |
| binary32 | 1.66 | 0.89 | 0.91 | 1.44 | 1.68 |
| binary64 | 1.52 | 0.84 | 0.81 | 1.43 | 1.62 |
| binary128 | 1.65 | 1.52 | 1.41 | 3.23 | 2.05 |
| binary256 | 1.72 | 1.66 | 1.69 | 4.04 | 2.31 |

The rounding mode doesn't matter: under `down` every row is within 10% of these. Even binary256
costs at most **4 µs**, so a sheet of a hundred binary256 `FMA`s computes in a quarter of a
millisecond. The value pass is not where floats cost.

**The extreme exponents** at binary256, where the largest and the smallest values meet:

| Case | µs |
| --- | --- |
| `FADD` largest + a subnormal, sticky alignment | 2.5 |
| the same, aligned exactly without a sticky bit | **1144** |
| `FMA` largest × 1 + a subnormal, sticky | 3.4 |
| the same, without a sticky bit | **1117** |
| `FDIV` largest / smallest normal (overflows), smallest / largest (underflows) | 0.6, 0.9 |
| `FSQRT` of the largest, of a subnormal | 3.7, 4.1 |

Two rules for the implementation follow, and T1 tests both:
- **An addend far below the other term becomes a sticky bit.** Aligning binary256's exponents
  exactly builds a BigInt of half a million bits, and one such `FADD` costs a millisecond. More
  than about p + 3 bits below the larger term's rounding point, the smaller term only decides the
  rounding direction, so it is replaced by one bit there. The prototype's 0 mismatches include
  this path.
- **No path shifts by an exponent before checking it.** `FDIV` and the conversions compare
  exponents first. A result beyond the range overflows or underflows without the BigInt ever being
  built, the way the integer spec guards shift amounts. `roundToFormat` doesn't do this (it is fine
  for typed text, whose exponent the parser bounds first), which is why the operations get
  `roundScaled`.

**The text is the real cost at binary256,** and it exists today in the bits sheet:

| Case | µs |
| --- | --- |
| `floatText` of a random binary256 (exponent ±2000) | 22 |
| `floatText` of the largest binary256, or of a subnormal | about 5,170 |
| the hover's exact text (800 digits) of the largest binary256 | 8,150 |

A body showing a value near binary256's extremes costs about 5 ms each time it renders.
- The values keep their identity while they are equal ([Graph and Values](../GRAPH.md#values)), so
  that is only when the value changes.
- The hover's 8 ms is paid on hover only.

That is acceptable for a format nobody's hardware has. T2 memoizes the text on the pattern and
format, so a re-render with the same value costs nothing. If a sheet of extreme binary256 values
ever feels slow, the cut is in `shortestDigits`, not in the operations.

## 11. The test plan

All in jest, in `src-app/utils/float/` for the core (T1) and beside `operations.test.ts` for the
nodes (T2, T3).

**Oracles, computed at test time, never stored:**

| What | Oracle |
| --- | --- |
| binary64 `+ − × ÷ √`, nearest | JavaScript arithmetic and `Math.sqrt` on the decoded numbers |
| binary32 `+ − × ÷ √`, nearest | `Math.fround` of the binary64 result: binary64 holds 2p + 2 bits of binary32, so rounding twice gives the correctly rounded answer for these five (the prototype confirmed it on 100,000 cases) |
| `FMA` in every format, every format above binary64, every directed mode | the exact BigInt rational of the inputs, rounded by an independent path. For nearest that is the core's `roundToFormat`, already tested against `Number()`. A directed result is the nearest one, moved by `nextUp` / `nextDown` when the exact rational is on the other side |
| the flags | from the same rationals: `NX` when the exact value differs from the result; `OF` when the result rounded with an unbounded exponent exceeds the largest value; `UF` from the definition in [Flags](#flags) |
| `FMIN` / `FMAX` | `Math.min` / `Math.max` for binary64, comparing ±0 with `Object.is` and NaN by class |
| compares | JS `===`, `<`, `<=` for binary64, plus the trichotomy property over every format |
| `ITOF` int64 → binary64, `FTOI` binary64 → int32 and int64, `FCVT` binary32 ↔ binary64 | WebAssembly's correctly rounded and saturating instructions (`f64.convert_i64_s`, `i32.trunc_sat_f64_s`, `i64.trunc_sat_f64_s`, `f32.demote_f64`, `f64.promote_f32`), from a module of a few bytes built in the test. Node's `WebAssembly` runs under jest |

**Samples:**
- **Seeded random**, with the seed written in the test:
  - 20,000 cases per operation for binary32 and binary64, in three mixes: random patterns of every
    class, near-by normals, and constructed hard cases (cancellation `a + (−a·(1 ± ulp))`, exact
    ties, results at the subnormal boundary);
  - 2,000 per operation for binary128 and binary256.
- **Exhaustive for the 8-bit formats:** every pair of E4M3 and E5M2 patterns (65,536) for every
  binary operation, in every mode. That covers the FP8 overflow, NaN and subnormal rules
  completely.
- **binary16 and bfloat16:** 100,000 random pairs each.
- **The split (task 93 fix 1).** The whole plan takes about 150 s under jest, so `npm test` checks
  every 29th case of each sample loop (seeded, the same cases on every run), about 6 s.
  `npm run test:float-full` (`FLOAT_SAMPLES=full`) checks every case, and the `float-full.yml`
  workflow runs it on the self-hosted Linux runner for pull requests that change
  `src-app/utils/float/` ([CI checks](../../../../setup/ci.md#float-full)).

**The IEEE special cases, per operation, written out as inline cases with their standard answers:**

| Operation | Cases |
| --- | --- |
| `FADD`, `FSUB` | ∞ − ∞ → qNaN + NV; ∞ + ∞; x + (−x) → +0, and −0 under `down`; (−0) + (−0) → −0; (+0) + (−0) in all four modes; the largest + the largest in every mode (∞ or max); ties to even; tiny − tiny into the subnormals (UF only when inexact) |
| `FMUL` | 0 × ∞ → qNaN + NV; −0 × +5 → −0; the underflow example (NX, no UF); overflow per mode; E4M3 overflow → NaN, and → 448 under `toward-zero` |
| `FDIV` | 0/0, ∞/∞ → qNaN + NV; 1/0 → +∞ + DZ; −1/+0 and 1/−0 → −∞; 1/∞ → +0; ties; E4M3 ±1/0 → its NaN of that sign + DZ |
| `FSQRT` | √−1 → qNaN + NV; √−0 → −0; √+∞ → +∞; √−∞ → qNaN + NV; √2 inexact; √4 exact |
| `FMA` | 0 × ∞ + qNaN → that qNaN + NV; ∞ × 1 + (−∞) → qNaN + NV; a case where `FMUL` then `FADD` differs from `FMA`; the sign of an exact zero (`1 × 1 + (−1)` → +0, −0 under `down`) |
| `FNEG`, `FABS` | sNaN keeps signaling, no flag; −0 ↔ +0 |
| `FMIN`, `FMAX` | (−0, +0) both orders; qNaN and sNaN inputs (NV only for sNaN); equal operands |
| compares | NaN in each port, quiet and signaling (NV per compare); −0 = +0; ±∞ |
| NaN propagation | both inputs NaN in each order and kind: the first sNaN, else the first qNaN, quieted with its payload |
| `ITOF` | 2^24 + 1 → 2^24 in binary32 (a tie); int8 −128 → E4M3 −128; int16 1000 → E4M3 NaN + OF; 0 → +0; the overflow thresholds, including 2^1024 − 1 → binary64 ∞ and 2^128 − 2^119 → bfloat16 ∞ |
| `FTOI` | NaN → 0 + NV; ±∞ → the limits + NV; 2^31 → int32 max + NV; −0.5 → 0 + NX (signed and unsigned); −1.0 unsigned → 0 + NV; a binary256 near 2^262143 into 1024 bits, with the timing asserted under a bound |
| `FCVT` | binary32 0.1 → binary64 (exact); binary64 0.1 → binary32 (NX); 70000 → binary16 (+∞, OF); 1e-8 → binary16 (UF, NX); sNaN → quiet with its payload's top bits + NV; NaN → E4M3 `0x7F` with the sign; ±∞ → E4M3 `0x7F` / `0xFF` in every mode, no flag |

**Fixtures:** frozen inputs only, no output goldens (the user, 2026-10-29).
- No released build wrote a float node, so there is no released file to freeze.
- The format tests build their documents inline and assert the properties that matter:
  - each field read on its operations and dropped on the others;
  - an unknown `format`, `targetFormat` or `rounding` string → the node is opaque and written back
    byte-equal;
  - a non-string → the document is refused;
  - the existing v2 goldens still pass.
- The 1.5.4 inputs are untouched.

**Nodes (T2, T3):**
- `compute` for each operation;
- the format resolution table and its invalid rules, with port ids;
- the tag on each result, and `sameValue` with it;
- copy text with and without flags;
- `create()` for each id;
- the 1-bit and integer results' signs;
- a Number monitor row test for a tagged bfloat16 value.

**Browser checks, per task:**
- every new node at 100% beside an integer `ADD` in Wrap mode, and side by side with master;
- the menu, opened;
- the format and rounding pickers, opened;
- the `≈` and its hover;
- a red dot with its tooltip;
- an exported SVG and PNG.

## Not in this spec

| | Why |
| --- | --- |
| `FTOI` with a rounding mode (C's `lrint`, `round`) | decided "truncating like C"; a rounding row whose default differs from the others' is a trap. A later `FROUND` (`roundToIntegral`, float to float) and `FTOI` together give it |
| A saturate option for FP8 conversion | the decision takes OCP's non-saturating mode; saturation (`__NV_SATFINITE`, ONNX's default) is one boolean on `FCVT` and `ITOF` later, a new optional field that an older float build would have to treat as opaque (the same table as `format`) |
| `FREM`, `FROUND`, `FSCALE`, `FLOGB`, `FCLASS`, `FCOPYSIGN`, `FNEXTUP` | not in the decided list. `FCLASS` and `FNEXTUP` are the cheapest later additions: the core has `decodeFloat` and `nextUp` already |
| Typing bfloat16 and E5M2 in a Number, and unlocking its 256-bit FLOAT row | Number node work, not operations; follow-ups in the report. `FCVT` from binary32 covers the first today |
| x87 80-bit, decimal floats | no 80-bit word exists, and decimal floats are another family |
| Trapping exceptions, dynamic rounding from a "control register" node | flags are ports and rounding is per node; a sheet has no global FPU state, and that is the point |
| A float literal node | the Number's FLOAT row is one ([What exists today](#1-what-exists-today)) |

## Implementation

Four tasks, split the way the integer spec's were. Each carries its own tests and its changelog
entry in its PR. All four are done, in 4.2.0:

1. **T1, the core arithmetic (M).** Done: task 93, PR #65. No UI and no format.
   - `round.ts` (`roundScaled`: four modes, five flags, after-rounding tininess, the overflow table,
     E4M3's NaN, sticky alignment, exponent checks before shifts).
   - `arith.ts`: all 17 operations' float math, the NaN rules and the zero-sign rules.
   - The whole core test plan: the oracles, the exhaustive FP8 pairs, the special-case table, and
     timing bounds for the far cases.
   - The prototype in the evidence folder is the starting point, not the code.
2. **T2, the calculator foundation and the arithmetic (L).** Done: task 94, PR #66.
   - The value: `ComputedValue.float` and `sameValue`.
   - The format: the four fields, `OPERATION_FLAGS`, `hasUnknownKind`'s value check,
     `serialize.ts`, the `DOCUMENT_V2.md` rows above, and the inline codec tests.
   - The ten arithmetic ids, the `Float` menu with its dividers, the role labels and tooltips.
   - In `OperatorNode`: the format picker (Auto and its resolution), the rounding row, the five
     flag rows with their marks, and the float value display (`CompactNumberView` with
     `floatFormat`, the `≈`, the hover, the chip, the memoized text).
   - The invalid rules, copy text, and the Number monitor's FLOAT row reading the tag; i18n.
   - Its browser checks.
3. **T3, compares and conversions (M).** Done: task 95, PR #67. `FEQ`, `FLT`, `FLE`, `FUNORD`;
   `ITOF` (Auto by width), `FTOI` (`targetBits`, "Unsigned result", decided before shifting) and
   `FCVT` (`targetFormat` with its picker and unset state); their tests and browser checks.
4. **T4, docs (S).** Done: task 96.
   - The words help page's float section.
   - `EXPORT.md`'s cell.
   - `NODE_KINDS.md`'s `operation` row: the Float menu in the palette table.
   - This spec's status, "Implemented in …", like `OPERATION.md`'s.
   - The welcome screen's links checked before the tag.
