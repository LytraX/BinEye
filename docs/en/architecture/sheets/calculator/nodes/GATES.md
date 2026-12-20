# Gates, Gate Icons and Composites

Status: Approved (the user, 2026-11-05). Implementation in 4.1.0. Spec 2 of Phase H (`calculator-math-and-logic.md`, "Order" step 2),
for 4.1.0. It builds on [Operation Nodes](OPERATION.md) (spec 1, approved 2026-11-03) and changes none of
its decisions.

Decided (the user, 2026-11-05): BUF is out; the symbols are ANSI/IEEE distinctive shapes only, with no
setting; menu entries are icon + name; HA and FA are bitwise at any width; the composites are `operation`
ids; a full adder without a carry-in has no value; the multiplexer's data labels are `0` .. `5`. See "The new
gates", "Gate icons", "Menus and toolbar" and "Built-in composites".

Decided (the user, 2026-11-05): no drawing beside the value. The proposal moved the junction points. The gate
symbol is a **small icon in the top-right corner of the node body**, drawn at about 60% opacity, with no pins
and no anchoring. Ports, port positions, the value display and the node size stay exactly as on `master`.
The input-count spinner stays in its corner, as on `master`, and the proposed `Inputs` option row is
dropped. The outline is `text-secondary` at a reduced opacity, and the body is tinted with the node accent.
See "Gate icons".

Decided (the user, 2026-11-05): Math, Compare and Width keep their mnemonics, set in a **bordered chip** in
the app's chip style. The chips share a fixed-width column with the icons, so the names line up. The Bits
menu's counting entries use the same chips. See "Menus and toolbar".

Decided at approval (the user, 2026-11-05): the toolbar buttons stay **text only**. Icons on `Logic` and
`Bits` would widen bar 1 by 52 px and move the toolbar's third row from about 1504 px to 1556 px; the icons
live in the menus. The 6-input multiplexer grows about 25 px to keep the 14.6 px dot pitch (open question
14, a).

This spec adds three things to the `operation` kind:

| | Today (4.1 master) | This spec |
| --- | --- | --- |
| Gates | AND, OR, XOR (2 to 6 inputs), NOT | + NAND, NOR, XNOR (2 to 6 inputs) |
| Gate and shift nodes | header label, the body | the same body, plus a small symbol icon in its top-right corner |
| Palette menus | `AND  And`, `<<  Shift left`, `POPCNT  Pop count`: one string, nothing lines up | a fixed symbol column (an icon, or the mnemonic in a chip), then the name |
| Toolbar | `Logic`, `Bits` | unchanged: text only |
| Composites | none | half adder `HA`, full adder `FA`, multiplexer `MUX` |
| Format | 34 operation ids | 40 operation ids; no new field, no new type |

Every addition is a new value of the stored `operation` field, so a build that does not know it keeps the
node whole and computes nothing through it ([Format](#7-format)). The icons are display only: they store
nothing, move no port and change no node's size.

The visual proposals are in the task 79 report: screenshots of the icons in the running app, master beside
them, the menus, the toolbar and the export.

---

## 1. Rules this spec inherits

From spec 1 and the user's later decisions, none reopened here:

- **Gates are unsigned**, even with signed operands (OPERATION.md, "Logic"). Every gate result below
  is unsigned.
- **Logic widens by zeros** to the widest connected operand, as 2.0 does (OPERATION.md, "Width").
- **A gate ignores unconnected inputs** and needs two connected ones (OPERATION.md, "What 2.0 does
  today").
- **No per-input invert on a known id.** OPERATION.md warns that a 2.0 build drops a stored invert on a
  gate it knows, and then computes another number with nothing on screen. This spec stores no invert
  anywhere. Inversion exists only as new ids (NAND, NOR, XNOR), which 2.0 keeps opaque.
- **Header labels are upper-case mnemonics** (the user, 2026-11-04): `NAND`, `NOR`, `XNOR`, `HA`, `FA`,
  `MUX`.
- **Labels are not translated** (OPERATION.md): port labels are raw ASCII marks, and the tooltips are the
  translated half.
- **UI** (the user's reviews of tasks 73-78):
  - options sit in one right-aligned column under the value;
  - text uses Joy `text-primary` / `text-tertiary`, never `--node-text-color`;
  - controls stay at their normal size, and existing components are reused;
  - a port tied to a row uses the anchor system;
  - the export draws what the screen shows.
- **Existing nodes do not move** (the user, 2026-11-05): no change in this spec may move a port or resize
  a node that a 2.0 or 4.1 file already has.

---

## 2. The new gates

### NAND, NOR, XNOR

| Stored id | Label | Name (menu) | Inputs | Formula | Width | Sign |
| --- | --- | --- | --- | --- | --- | --- |
| `bitwise-nand` | `NAND` | `Nand` | 2 to 6, `inputCount` | `~(A & B & ...)` | widest connected input | unsigned |
| `bitwise-nor` | `NOR` | `Nor` | 2 to 6, `inputCount` | `~(A \| B \| ...)` | widest connected input | unsigned |
| `bitwise-xnor` | `XNOR` | `Xnor` | 2 to 6, `inputCount` | `~(A ^ B ^ ...)` | widest connected input | unsigned |

- **Each is the complement of its 2.0 partner,** masked to the width: `NAND = NOT(AND)`, with the same
  widening, the same inputs and the same empty state. In code each is one line,
  `bitwiseNot(logicGate(combine, inputs))` (`tools/words/node-types/operation/operations.ts`), and `null` when
  `logicGate` is `null`.
- **Zero widening shows in the high bits.** NAND of an 8-bit `0x0F` and a 16-bit `0x00FF` is `0xFFF0`:
  the AND is `0x000F` at 16 bits, and its complement sets the high byte. That is what "complement of the
  AND" means at mixed widths, and it follows from OPERATION.md's zero-widening rule.
- **XNOR with more than two inputs means "an even number of ones".** It is the complement of the
  multi-input XOR, which 2.0 already defines as the running `^` (an odd number of ones). Per bit, the
  result bit is 1 when an even number of the inputs have that bit set. This is how a chained XOR followed
  by an inverter reads, and how IEEE 91's `=1` reads complemented. The other reading, "all inputs equal",
  is not offered. The help text says so in one sentence.
- **Ports are exactly AND's** (`model.ts:382-399`): `input-a` .. `input-f`, labelled `A` .. `F` and spread
  by AND's formula. Their tooltip is `Value` (`operationPort.value`). `output` sits at `x: 1, y: 0.5` with
  the tooltip `Result` (`operationPort.result`). There are no flags.
- **Empty and invalid:** with fewer than two connected inputs there is no value; the body shows `?` and no
  dot turns red (the 2.0 rule). There is no invalid state, since every pattern has an answer.
- **The input count** is the 2.0 corner spinner (`DynamicConnectionSpinner`), unchanged. `create()` writes
  `inputCount: 2`, as for AND.

`hasDynamicInputs` (`tools/words/node-types/operation/model.ts`) gains the three ids. Their receivers, the
spinner and `setInputCount`'s edge pruning (`tools/words/edit/calculator-sheet.ts`) then work as
they do for AND.

### NOT already exists

`bitwise-not` stays as it is: one input `A`, `~A` at A's width, unsigned. It gets the corner icon and
nothing else.

### BUF: out

Decided 2026-11-05. A buffer passes `A` through unchanged, and because gates are unsigned, a BUF here would
compute exactly what `as-unsigned` (`UNSIGNED`) computes. It has no electrical meaning in a calculator, and
a stored id is permanent.

---

## 3. Gate icons

### The symbol: ANSI/IEEE distinctive shapes

Decided 2026-11-05: ANSI/IEEE 91 distinctive shapes, no IEC style and no setting. At 25% zoom the shapes
still tell AND from OR, while IEC rectangles all look alike and need a glyph that the export would have to
draw as paths.

### Where it sits: the top-right corner of the body

A small icon, absolutely positioned in the top-right corner of the node body, drawn discreetly. It has no
pins and no anchors. **The body is otherwise exactly `master`'s**: the ports, their positions, the corner
spinner, the value display, the option rows and the node size.

```
  1-bit AND (2.0 body + icon)              6-input OR
  +====================================+   +====================================+
  |               AND                  |   |                OR                  |
  [-|+]                          [D>]  |   [-|+]                          [)>]  |
  |o A                                 |   |o A                                 |
  |                 1                  |   |o B                                 |
  |          1 BIT | UNSIGNED         o|   |o C              1                  |
  |                 ●                  |   |o D       1 BIT | UNSIGNED         o|
  |o B                                 |   |o E               ●                 |
  +====================================+   |o F                                 |
   360 x 146, as master                    +====================================+
                                            360 x 146, as master

  << with its options                       1024-bit AND (the longest decimal)
  +====================================+   +==========================================+
  |                <<                  |   |                  AND                     |
  |                              [▤←]  |   [-|+]                                [D>]  |
  |                74                  |   |  179769313486231590772930519078902473...  |
  |o VALUE    8 BIT | UNSIGNED        o|   |  ... nine lines of digits ...            |
  |               ○●○○●○●○             |   |o A          1024 BIT | UNSIGNED           |
  |o SHIFT                             |   |     oooooooooooooooooooooooooooooooo    o|
  |          Amount 0..8  [- 1 +]      |   |o B  oooooooooooooooooooooooooooooooo     |
  |                Carry (CY) [x]     o|   |     ...                                  |
  +====================================+   +==========================================+
   360 x 205, as master                     394 x 635, as master
```

`[D>]` is the AND shape, `[)>]` the OR shape and `[▤←]` the shift-left icon, each about 20 px tall. The node
sizes are the ones measured on `master`, with and without the icon (`79f1-pair-gates.png`,
`79f1-pair-1024.png`).

**Which nodes get one:**

| Nodes | Icon |
| --- | --- |
| AND, OR, XOR, NOT, NAND, NOR, XNOR | the gate's ANSI shape, always drawn with two inputs (NOT with one): the dots already show the input count |
| `<<`, `>>`, `>>>`, ROL, ROR | the Bits menu icons ([The icons](#the-icons)) |
| HA, FA, MUX | the composites' block and trapezoid ([Built-in composites](#5-built-in-composites)) |
| every other operation | none: no standard symbol, and the user moved those headers from symbols to mnemonics (F6) |

### Positioning, and why it clips nothing

```
NodeShell root  (position: absolute, placed by the engine)
├─ NodeHeader   (the hover buttons live here)
└─ BaseNode .root  (position: relative)                         base-node.module.scss
   └─ BaseNode .container  (position: relative; no overflow)    <- the containing block
      ├─ the kind's container  (nodes.module.scss .container: overflow: hidden, static)
      │  ├─ DynamicConnectionSpinner  (position: absolute, translate(-50%, 3px))
      │  ├─ the value, the option rows ...
      │  └─ the corner icon  (position: absolute; top: 6px; right: 8px)   <- new, last child
      └─ the ConnectionDots
```

- **The icon is the last child of the kind's container** (`nodes/nodes.module.scss .container`, the
  element with `overflow: hidden`). It is `position: absolute; top: 6px; right: 8px; opacity: 0.6;
  pointer-events: none`, with `aria-hidden="true"`.
- **No element gets `position` that it does not have today.** The kind's container stays static, so the
  icon's containing block is BaseNode's `.container` (`nodes/base/base-node.module.scss`, the node canvas library's `features/node-canvas/nodes/base-node.module.scss` since task 110, already
  `position: relative`). The spinner positions against that same element, and that element does not
  clip. Measured: the icon's `offsetParent` is BaseNode's `.container` on every node checked.
- **This is the opposite of task 73's F4.** There, `position: relative` on the kind's container made the
  `overflow: hidden` element the spinner's containing block, so the spinner's left half, hanging past the
  edge, was clipped. Here nothing becomes a containing block, so the spinner keeps its containing block
  and both its buttons. The icon is a leaf with nothing positioned inside it, and it lies wholly inside
  the body, 6 px and 8 px in from its edges, so the `overflow: hidden` ancestor never cuts it.
- **It takes no layout space**, so it cannot move anything. Measured with the app's engine: every node's
  size and every dot's screen position are identical with and without the icon. The checked nodes were the
  1-bit AND, NOT, the 8-bit AND, the 6-input OR, `<<` and ROL with their option rows, and the 1024-bit AND.

### What it sits next to

The distance from the icon's box to the nearest drawn thing in the body, measured at 100% on `master`'s
bodies with every leaf box, text line (`Range.getClientRects`) and dot checked:

| Node | Nearest | Gap |
| --- | --- | --- |
| AND, 2 inputs, 1 bit | the output dot | 25.7 px |
| AND, 2 inputs, 8 bits | the output dot | 25.7 px |
| OR, 6 inputs, 1 bit | the output dot | 25.7 px |
| NOT | the output dot | 25.7 px |
| `<<`, ROL, with Amount and Carry rows | the output dot | 55 px |
| AND, 1024 bits, all ones (the longest decimal, nine wrapped lines) | the value text | 16.5 px |

- **The value display** is centred, and at 32 bits or more it is 320 px wide in a 360 px body. Its text
  starts below the value container's margin and padding (26 px), while the icon ends 26 px from the body's
  top; at 1024 bits the wrapped decimal clears it by 16.5 px.
- **The header's hover buttons** are in the header, not the body. The right one ends 8 px above the icon
  (its bottom at 571 px, the icon's top at 579 px, on the 8-bit AND), so they never touch, and their right
  edges line up within 3 px.
- **The option rows** (Amount, Wrap, the flags) are at the bottom right, under the value: 55 px away on the
  shift and the rotate.
- **The spinner and the input dots** are on the left edge. The input count changes only the left edge, so
  2 to 6 inputs give the same icon clearance (measured at 2 and 6).
- **The flag dots** ride their rows on the right edge, below the value, like the output dot.

### Colour and opacity

| Part | Value |
| --- | --- |
| outline | `currentColor` = `var(--joy-palette-text-secondary)` (`#CDD7E1`), `stroke-opacity="0.75"` |
| body | the root's `fill: var(--node-accent-color)`, `fill-opacity="0.35"`; a bubble is `fill="none"` |
| the whole icon | `opacity: 0.6` |
| effective | outline at 45%, body tint at 21% |

The outline's 0.75 was chosen by eye against 1.0 and 0.5 (`79f1-stroke-opacity-x4.png`). At 1.0 the icon
competes with the value. At 0.5 the outline sinks into the tint, while 0.75 still reads as a drawing. The
icons were checked on a light, a white and a dark accent, and since then on the operations' own
([Colours](../NODE_KINDS.md#colours)). On every one the outline carries the shape, and the tint only colours it.
No hex value is written in the component: the colours come from the two tokens the node already sets
(`useNodeColors`, `nodes/use-node-colors.ts`).

### Sizes

One drawing set in base units (a gate body 40 tall, pins 16 apart), drawn at two scales:

| Where | Scale | On screen | Stroke on screen |
| --- | --- | --- | --- |
| node corner | 0.45 | AND 22.9 x 19.8, OR 24.8 x 19.8, NOT 21.1 x 19.8; the shift and rotate icons 28 x 20 | about 1.45 px |
| sidebar (`'menu'`) | 0.36 | about 16 tall; the shift and rotate icons 21 x 15 | about 1.25 px |

The corner icon scales with the world, like every border and wire, so at 25% it is about 5 px tall. It is a
mark, not a reading aid, and at that zoom the header text is not readable either.

### Implementation form, and the export

One component, `nodes/operator/gate-icon.tsx`: `GateIcon({ kind, size })`, where `size` is `'corner'` or
`'menu'`. It returns an inline `<svg>`. The shift and rotate icons and the composites' block and trapezoid
are in the same file. The corner wrapper is a `span` in `operator-node.tsx`, styled in
`operator-node.module.scss`.

**The export draws it with no export code.** Traced through the walker:

- `walk` meets the `SVGSVGElement` and calls `pushIcon` (`export/measure-scene.ts:519-520`);
- `pushIcon` serialises the children, replaces `currentColor` with the computed colour, keeps the root's
  computed `fill` and its `viewBox` (`measure-scene.ts:412-431`), and passes on the opacity it inherits
  from the wrapper;
- `renderIcon` writes a nested `<svg>` (`export/render-svg.ts:346-356`).

Checked with the app's own `exportCalculatorSheet`: an AND's icon is written as
`<svg ... fill="<the node's accent>" opacity="0.6"><g stroke="#cdd7e1" ... stroke-opacity="0.75">`.

The component must keep the walker's rules:

1. strokes are `currentColor`;
2. the body fill comes from the root's CSS `fill`, and per-shape differences are attributes
   (`fill-opacity`, `fill="none"`);
3. stroke width, caps, joins and `stroke-opacity` are attributes on a child `<g>`: of the root's own
   attributes the export copies only the width, caps and joins (for an icon library's icons);
4. there are no classes and no `var()` inside the SVG;
5. there is no `<text>`;
6. the root has a `viewBox`.

---

## 4. Menus and toolbar

### The sidebar

The operations are in the operations sidebar now ([Palette](../NODE_KINDS.md#palette-palette)); the
menus and the toolbar's buttons the rest of this section specifies are gone. What stays of it is the
entry's symbol, the same icons and the same chip. What's different:

- The name comes first, at the left as every other node's, and the symbol goes to the row's far
  right, before the pin. There is no symbol column. The nodes without a symbol have their ports
  there ([Palette](../NODE_KINDS.md#palette-palette)).
- The icons are smaller: the gates and the composites 16 px tall, the shifts and the rotates 21 x 15.
- The entries are the sidebar's rows, in `features/sheets/calculator-sheet/sidebar-entries.tsx`
  (`entrySymbol`) and `calculator-sheet.module.scss`; a row's text reads `Add ADD`.
- The thin line before the composites is drawn in the Logic group only, not among the pinned
  entries or a search's results.

### The entry: a symbol column, then the name

Every operation entry has two columns: a **symbol column** of one fixed width, then the **name**. The
column holds the entry's icon, or, for an entry without one, its mnemonic in a chip.

```
  ( Math )                                 ( Bits )
  +=============================+          +=================================+
  |  ( ADD )      Add           |          |   ▤▤← ▢       Shift left        |
  |  ( SUB )      Subtract      |          |   ▤▤▢ →       Shift right       |
  |  ( MUL )      Multiply      |          |   ▢▤▢ →       Shift right, zeros|
  |  ( DIV )      Divide        |          |   ↻ ▤▢▤       Rotate left       |
  |  ( MOD )      Remainder     |          |   ↺ ▤▢▤       Rotate right      |
  |  ( NEG )      Negate        |          |  ( POPCNT )   Pop count         |
  |  ( ABS )      Absolute      |          |   ( CLZ )     Leading zeros     |
  |  ( MIN )      Minimum       |          |   ( CTZ )     Trailing zeros    |
  |  ( MAX )      Maximum       |          |   ( MSB )     Highest bit       |
  +=============================+          |  ( PARITY )   Parity            |
                                           |   ( BIT )     Bit test          |
   |<-- 73 px -->|<- name                  +=================================+
   chips centred in the column              icons and chips share the column
```

The Logic menu is the same column holding the seven gate shapes, a divider, and the three composite icons.
Compare and Width are chips only. All five were built in the real menus (`79f1-menus-2x.png`,
`79f1-menus-100.png`).

**The chip** is the app's own chip: the `8 BIT | UNSIGNED` label of `CompactNumberView`
(`src-app/ui/controls/compact-number/shared/compact-number-input.module.scss:104-121`), with a border added:

| Property | Value |
| --- | --- |
| font | Inter, `0.7rem` (11.2 px), weight 400, `text-transform: uppercase`, `line-height: 1.3` |
| colour | `var(--joy-palette-neutral-400)` on `var(--joy-palette-neutral-800)` |
| border | `1px solid var(--joy-palette-neutral-700)`, the chip's own divider colour |
| padding, radius | `0 6px`, `6px` |
| width | its text: the chip hugs its mnemonic |

**The column** is fixed at **73 px** in every palette menu. That is the measured width of the widest chip
any menu holds, `UNSIGNED`, at the style above. Icons and chips are centred in it, and the name starts 10 px
after it, so the names line up down each menu and at the same offset in all five. Mnemonics are not
translated, so the width cannot change with the locale. A browser check measures every chip against the
column.

**Icon + name** (decided 2026-11-05): an entry with an icon shows no mnemonic, because the header shows it
once the node is placed.

### The icons

- **Gates and composites:** `GateIcon` at `size="menu"`, the same ANSI drawings small, at full opacity
  (the corner's 60% is for the node body only).
- **Shifts and rotates**, 28 x 20: three bit cells under an arrow. The cell that comes in says what the
  operation fills with (`79-menu-bits-2x.png`, unchanged):

| Entry | Icon |
| --- | --- |
| `<<` Shift left | an arrow to the left; the right cell is hollow (a zero comes in) |
| `>>` Shift right | an arrow to the right; the left cell is filled (a copy of the sign bit comes in) |
| `>>>` Shift right, zeros | an arrow to the right; the left cell is hollow |
| `ROL` Rotate left | an arrow leaving the left end, running over the top and into the right end |
| `ROR` Rotate right | the mirror of ROL |

### The toolbar buttons

Unchanged: `Logic` and `Bits` stay text only, like the other buttons (decided at approval, 2026-11-05).
An icon before each was proposed. It widened bar 1 from 336 px to 388 px, so the toolbar's third row
would appear at about 1556 px instead of 1504 px. The icons live in the menus instead.

### Accessible names

No entry loses its text. The name is the entry's accessible text, and every icon is `aria-hidden="true"`.
A chip is real text, so a screen reader reads `ADD Add`. Menu items are still plain `div`s with no role
(`src-app/ui/menu/menu-item.tsx:117-124`); a `role="menuitem"` for the whole menu is a follow-up, not this
spec's work.

### What changes in code

| Where | Change |
| --- | --- |
| `MenuItemProps` (`src-app/ui/menu/types.ts:19-29`) | `symbol?: ReactNode`; `menu-item.tsx` draws a fixed-width column before the label when an item has one. `label` stays a string, because it is the submenu path key (`menu-item.tsx:20`) |
| `menu.module.scss` | the column (73 px, centred) and the chip class |
| `PaletteItem` / `PaletteEntry` (`node-types/types.ts`, `node-types/palette.ts`; since task 110 their fields are the node canvas library's, `features/node-canvas/kinds/`) | `icon?: ComponentType` beside `nameKey`, carried by `entriesOf` |
| `palette-menu.tsx:63-69` | an entry with a `nameKey` renders `symbol` = its icon or a chip of `t(labelKey)`, and `label` = `t(nameKey)` |
| `operation/palette.ts` | `icon` on the gates, the composites, the shifts and the rotates |

---

## 5. Built-in composites

### In or out of 4.1

| Composite | 4.1 | Why |
| --- | --- | --- |
| Half adder | **in** | the first composite every course draws; with two Switches and two LEDs it is a complete lesson |
| Full adder | **in** | the half adder's partner; chained, it builds a ripple adder on a sheet |
| Multiplexer | **in** | useful beyond teaching: it picks one of several values by a Switch or a computed index |
| Decoder | out | an n-bit input has 2^n outputs, and the widths a value can have are 1 and 8 to 1024, so there is no 2-bit input to decode. The one-hot form, `1 << n`, is `<<` with its amount port |
| Demultiplexer | out | the decoder's problem, plus a data input |
| Comparator (`A<B`, `A=B`, `A>B` outputs) | out | `LT`, `EQ` and `LE` exist; a three-output node adds a body and no capability |
| Encoder, priority encoder | out | `MSB` (`highest-bit`) is the priority encoder |
| Latches, flip-flops, counters | out | they need state and feedback, and the graph refuses loops (GRAPH.md, "Values") |

### What a composite is in the model

An **`operation` id**, not a new type (decided 2026-11-05):
- 2.0 keeps an unknown id opaque, exactly as it would an unknown type;
- the composites reuse the operations table, the operator body, the Logic menu and the operation colour;
- the stored `type` space stays free for spec 3's user groups.

**Several outputs** follow the operation node's existing rules:
- a node's `compute` returns one value per port, and the graph keeps values per port (GRAPH.md, "Values");
- the flag ports and the selectors already work this way;
- the main result is the `output` dot at `x: 1, y: 0.5`, as on every operation;
- the second output is an extra transmitter **anchored to its row**, as F7 anchors each flag port to its
  option row.

The row is DIV's `REMAINDER` row: `NodeKindModel.detail` (`tools/words/node-types/operation/model.ts`), drawn
at `operator-node.tsx:281-295`. For `HA` and `FA` it is a `Carry` row under the sum. `value()` stays
`output`, and `detail()` returns the carry port's value.

### Width: bitwise, at any width

Decided 2026-11-05. A half or full adder works **on every bit at once**, like the gates:

- `HA`: `S = A ^ B`, `C = A & B`;
- `FA`: `S = A ^ B ^ CIN`, `C = (A & B) | (A & CIN) | (B & CIN)`;

computed at the widest connected input's width, with zero widening, unsigned.
- At 1 bit (Switches) this is the textbook part.
- At N bits it is N adders side by side whose carries are **not** passed along: `C` holds each bit's
  carry into the bit above.
- Nothing is lost. The tests assert, as exact integers, at every width, that
  `A + B = S + 2·C` (`HA`) and `A + B + CIN = S + 2·C` (`FA`).
- `ADD` with Carry propagates the carries and shows the sum; `HA` shows one step of the addition.

### Half adder `HA`

| | |
| --- | --- |
| Stored id | `half-adder` |
| Label, name | `HA`, `Half adder` |
| Receivers | `input-a` `A` at `y: 0.35`, `input-b` `B` at `y: 0.65`: the positions of every two-input operation (`model.ts:414-432`). Tooltips `First value`, `Second value` (`operationPort.firstValue`, `secondValue`) |
| Transmitters | `output` (the sum) at `x: 1, y: 0.5`, tooltip `Sum of each bit, carries left out`; `carry-out`, anchored to the Carry row (`positionMode: 'anchor'`, `anchorAlign: null`, `anchorVerticalAlign: 'center'`, fallback `y: 0.5`, as the flag ports, `model.ts:304-319`), tooltip `Carry of each bit, into the bit above` |
| Formula | `S = A ^ B`, `C = A & B`, masked to the width |
| Width, sign | widest of A and B, zero widening; both outputs unsigned |
| Empty | if either input is unconnected, neither output has a value, and the body shows `?`; the Carry row stays, reading `?`, so the carry dot never moves (decided 2026-11-05) |
| Invalid | none |
| Corner icon | a box with a Σ drawn as a path |
| Copy text | `Value: <S>`, then `Carry: <C>` |

```
  +====================================+
  |                HA             [Σ]  |
  |o A                                 |
  |                 1                  |
  |          1 BIT | UNSIGNED         o|   <- output (S), y 0.5
  |                 ●                  |
  |o B           CARRY  0             o|   <- carry-out, anchored to the row
  +====================================+
   the body of DIV with its remainder row, plus the corner icon
```

### Full adder `FA`

| | |
| --- | --- |
| Stored id | `full-adder` |
| Label, name | `FA`, `Full adder` |
| Receivers | `input-a` `A`, `input-b` `B`, `carry-in` `CIN`, at `y` 0.25, 0.55 and 0.85: AND's spread formula for three inputs (`model.ts:386`). `CIN`'s tooltip is `Carry into each bit` |
| Transmitters | `output` (S) and `carry-out` (C), placed as on `HA` |
| Formula | `S = A ^ B ^ CIN`, `C = majority(A, B, CIN)` per bit |
| Width, sign | widest of the three, zero widening, unsigned. A 1-bit `CIN` on an 8-bit adder carries into bit 0 only |
| Empty | if any of the three is unconnected, there is no value (decided 2026-11-05). A first stage's carry-in is a Switch left Off |
| Invalid | none |
| Corner icon, copy text | as `HA` |

`CIN` is a word label because it names a role rather than one of two symmetric values (spec 1's label
rule). It is three letters, inside the 40 px every short label gets (OPERATION.md, "The labels fit").

### Multiplexer `MUX`

| | |
| --- | --- |
| Stored id | `mux` |
| Label, name | `MUX`, `Multiplexer` |
| Receivers | data `input-a` .. `input-f`, the first `inputCount` (2 to 6, created as 2), **labelled `0` .. `5`**, tooltip `Sent on when SEL picks this input`; then `select`, labelled `SEL`, tooltip `Which input to send on, 0 is the top one`. All `n + 1` dots are on the left edge, spread by AND's formula for `n + 1` inputs, with SEL the lowest |
| Input count | the 2.0 corner spinner, as on AND; it changes the data inputs only |
| Transmitter | `output` at `x: 1, y: 0.5`, tooltip `The selected value` |
| Formula | `i` is SEL read as an unsigned integer at its own width; the output is data input `i`, unchanged |
| Width, sign | the selected input's own width and sign. A multiplexer routes a value rather than computing one, so the "gates are unsigned" rule does not apply |
| Empty | if SEL is unconnected, or input `i` is unconnected or has no value, there is no value and the body shows `?`. Inputs that SEL does not pick may be unconnected |
| Invalid | if `i ≥ inputCount`, SEL's dot is red with the tooltip `No input with this number`, and there is no value |
| Corner icon | the trapezoid |
| Copy text | `Value: <v>` |

```
  2 data inputs                            6 data inputs
  +====================================+   +====================================+
  |               MUX            [▷]   |   |               MUX            [▷]   |
  [-|+]                                |   [-|+]                                |
  |o 0                                 |   |o 0                                 |
  |                42                  |   |o 1                                 |
  |o 1       8 BIT | UNSIGNED         o|   |o 2              42                 |
  |                                    |   |o 3       8 BIT | UNSIGNED         o|
  |o SEL                               |   |o 4                                 |
  +====================================+   |o 5                                 |
                                           |o SEL                               |
                                           +====================================+
                                            7 dots; the body keeps 2.0's 6-input
                                            pitch, see below
```

- **SEL's position:** the lowest receiver, after the data inputs. A Switch wired from below reaches it
  without crossing the data wires, and its label says what it is.
- **Seven dots at 6 inputs:** AND's formula spreads its dots over 60% of the body. On `master`'s
  146-px-tall node, six dots are 14.6 px apart (measured, the 6-input OR); seven would be 12.2 px, closer
  than anything 2.0 draws. The MUX body therefore grows to keep 14.6 px: its value container's minimum
  height grows with the dot count (the first node kind whose body height depends on its input count;
  decided at approval, 2026-11-05). At 2 to 5 data inputs (3 to 6 dots) the pitch is already 14.5 px or more, and the MUX is
  360 x 146; only the 6-input MUX grows, by about 25 px.
- **The data labels are digits** because SEL picks by number: a Switch On picks the input labelled `1`
  (decided 2026-11-05).
- **SEL is a value, not select lines.** Lines would need `log2 n` one-bit ports and an order convention,
  while a value lets a Switch drive a 2-input MUX and a Number or a computed index drive the rest. A
  4-input MUX driven by two Switches is built as a tree of 2-input MUXes.

`hasDynamicInputs` covers `mux` for its data ports, and `receiverPorts` appends `select`. `setInputCount`
keeps `select`, because it compares port definitions (`calculator-sheet.ts:136-139`).

### What this leaves open for user-made groups (spec 3)

Not designed here; this is only what the spec must not close:

- **The `type` space.** Composites are operation ids, so a user group can be a new stored type of its own,
  with a nested graph.
- **Several named outputs**, each a value row with its dot anchored to it: the pattern `HA` and `FA` set.
- **The block icon.** The composites' corner icon is a box drawn from a component; a group can draw its own
  in the same corner.
- **Inversion stays an id or a group, never a field on a known id.**
- **No composite expands into gates** in 4.1. "Explode into gates" and "collapse into a group" belong to
  spec 3.

---

## 6. With Switches and LEDs

The sheet every check uses, and the first thing a user draws:

```
  [Switch On ]--o A                    [D>]
                         1                         [LED, lit]
                  1 BIT | UNSIGNED  o-------------o
  [Switch On ]--o B      ●
```

- A Switch sends 1 bit (`{ value: 0n | 1n, bits: 1 }`, `tools/words/node-types/switch/model.ts`), so a gate fed
  by Switches is 1 bit wide. Its body reads `0` or `1` over `1 BIT | UNSIGNED` and one bit dot, exactly as
  on `master`.
- An LED lights when its input is non-zero (`isLedLit`, `tools/words/node-types/monitor-led/model.ts`), so a
  gate's 1-bit output lights it exactly when the gate's truth table says 1.
- A gate with a 1-bit and an 8-bit input is 8 bits wide (zero widening). The LED then lights for any set
  bit, as MONITOR.md's rule already says.
- `HA` with two Switches and two LEDs (on S and C) shows the four rows of the truth table, click by click;
  `FA` adds a third Switch. A `MUX` with a Switch on SEL flips between two values.
- Built in the running app: two Switches On, the AND reads `1` and the LED is lit, with the corner icon
  (`79f1-corner-sheet.png`).

---

## 7. Format

### The v2 additions

Six new values of the stored `operation` field, and nothing else:

```jsonc
{ "id": "g1", "type": "operation", "operation": "bitwise-nand", "x": 0, "y": 0, "inputCount": 3 },
{ "id": "g2", "type": "operation", "operation": "bitwise-nor", "x": 0, "y": 200, "inputCount": 2 },
{ "id": "g3", "type": "operation", "operation": "bitwise-xnor", "x": 0, "y": 400, "inputCount": 2 },
{ "id": "h", "type": "operation", "operation": "half-adder", "x": 400, "y": 0 },
{ "id": "f", "type": "operation", "operation": "full-adder", "x": 400, "y": 200 },
{ "id": "m", "type": "operation", "operation": "mux", "x": 400, "y": 400, "inputCount": 2 }
```

and edges that name the new port ids, which are strings like any other:

```jsonc
{ "from": { "node": "h", "port": "carry-out" }, "to": { "node": "f", "port": "carry-in" } },
{ "from": { "node": "sw", "port": "output" }, "to": { "node": "m", "port": "select" } }
```

- `NODE_SUBTYPES.operation.known` (`src-shared/typescript/format/words/schema.ts:182-226`) gains
  `bitwise-nand`, `bitwise-nor`, `bitwise-xnor`, `half-adder`, `full-adder` and `mux`, and `BitOperations`
  (`src-shared/typescript/domain/blocks.ts:59`) gains the same six. `BitnumOperations`, the Bits
  sheet's own list, is untouched.
- `inputCount` is read as today (`optional(number())`). The app writes it on the three new gates and on
  `mux`, and the model clamps it to 2..6 when it builds ports ([What the 4.1 build does](#what-the-41-build-does)).
- There is no new field, no schema change other than the list, and no new type. The icons store nothing.

### Existing documents: nothing moves

Every node a 2.0 or 4.1 file already holds keeps its **size and every port position**:

- the icon is absolutely positioned and takes no layout space;
- the spinner stays where it is;
- no port changes its definition.

Measured with the engine on the checked nodes (above): sizes and dot positions are identical to `master`
(`79f1-pair-gates.png`, `79f1-pair-1024.png`). The only visible change on an existing gate or shift is the
icon itself.

### Ready to paste into `DOCUMENT_V2.md`

In the node table's `operation` row, replace "AND/OR/XOR carry `inputCount` (2–6)." with:

> AND, OR, XOR, NAND, NOR, XNOR and `mux` carry `inputCount` (2–6): an input gate's number of inputs, a
> multiplexer's number of data inputs.

In the D7 table's `operation` row, append after `as-unsigned`:

> `bitwise-nand`, `bitwise-nor`, `bitwise-xnor`, `half-adder`, `full-adder`, `mux`

Under that table, after the sentence about `switch`:

> The gates `bitwise-nand`, `bitwise-nor`, `bitwise-xnor` and the composites `half-adder`, `full-adder`,
> `mux` are new in 4.1: a build that does not know them keeps the node opaque (D7). Their ports
> `carry-in`, `carry-out` and `select` are ordinary port ids; edges naming them are kept by every build.

In "Edges", after the composers paragraph:

> Operations, new in 4.1: a half adder has `input-a`, `input-b`, `output` (the sum) and `carry-out`; a
> full adder adds `carry-in`; a multiplexer has `input-a` to `input-<f>` (its `inputCount` data inputs),
> `select` and `output`.

### What a 2.0 build does with each

Traced through the `v2.0.0` tag:

| What | 2.0.0 | Effect |
| --- | --- | --- |
| a new `operation` id | `hasUnknownKind` does not find the id in its `NODE_SUBTYPES.operation.known` (`schema.ts:338-356` at `v2.0.0`), so `OpaqueNodeV2Schema` reads the node (`:363`, the second arm of the nodes union at `:397`). It is kept whole, with its fields in their order, and written back unchanged | a frame named `operation.bitwise-nand` (`kindName`, `tools/words/node-types/models.ts` at `v2.0.0`; `nodes/unknown/unknown-node.tsx`) reading "Unknown node type", which can be moved and deleted |
| its `inputCount` | part of the opaque node | kept, unread |
| its ports | the frame has none (`NO_PORTS`) | edges into and out of it are kept but not drawn (DOCUMENT_V2.md, D7) |
| a node fed by it | its receiver reads `null`, because an unknown kind computes nothing | `?` with no red dot: nothing is silently wrong |
| an edge to `carry-out`, `carry-in` or `select` | port ids are never checked (DOCUMENT_V2.md, "Edges") | kept, invisible and valueless; it works again in 4.1 |
| an AND, OR, XOR, NOT or shift in a 4.1 file | known, as before | the 2.0 body without the icon; the same value, size and ports |
| a save in 2.0 | opaque nodes and all edges are written back (OPERATION.md, "What 2.0 does with a port that is not there") | the file returns to 4.1 intact |

Any 4.1 build made before this spec behaves the same way: its `known` list lacks the six ids, and its
reader is the same code.

### What the 4.1 build does

- It reads the six ids as known operations of the one `operation` kind (`kindOf` gives `operation`).
- It computes them through `operationFunctions` (`tools/words/node-types/operation/operations.ts`).
- An `inputCount` outside 2..6 on any input-count operation is clamped to 2..6 by the model, so `mux`'s
  index range is always the number of dots drawn. Today `ports()` draws `inputCount` dots while `compute`
  reads at most six (`model.ts:100-107` and `383-398`); only a hand-edited file can hold such a count.
- An edge into a port the node does not declare (`input-e` on a 2-input `mux`) is kept and carries no
  value, as for any port that is not there (OPERATION.md).

### What an older build drops

Nothing that changes a value. This spec stores **no setting on an existing id**, and no style setting
exists.

### Fixtures

One hand-written **input** fixture, `v2-gates-composites`, listed in `__fixtures__/README.md`. It holds:
- two Switches into each new gate (NAND at `inputCount: 3`, NOR, XNOR);
- a half adder whose `carry-out` feeds a full adder's `carry-in`;
- a `mux` with a Switch on `select`;
- LEDs on the outputs.

Its tests assert inline that:
- the reader keeps every id, `inputCount` and edge;
- the writer round-trips them;
- `hasUnknownKind` is false for each node.

There is no snapshot of what the code writes, per the fixtures rule.

---

## 8. i18n

All in `src-app/i18n/languages/en/tools/words.ts`, under `tools.words.nodes`.

```ts
operations: {
  // ...the 34 of spec 1, unchanged
  'bitwise-nand': 'NAND', 'bitwise-nor': 'NOR', 'bitwise-xnor': 'XNOR',
  'half-adder': 'HA', 'full-adder': 'FA', mux: 'MUX',
},
operationNames: {
  // ...the 34 of spec 1, unchanged
  'bitwise-nand': 'Nand', 'bitwise-nor': 'Nor', 'bitwise-xnor': 'Xnor',
  'half-adder': 'Half adder', 'full-adder': 'Full adder', mux: 'Multiplexer',
},
```

| Key | English |
| --- | --- |
| `operationPort.sumBits` | `Sum of each bit, carries left out` |
| `operationPort.carryOutBits` | `Carry of each bit, into the bit above` |
| `operationPort.carryInBits` | `Carry into each bit` |
| `operationPort.muxInput` | `Sent on when SEL picks this input` |
| `operationPort.muxSelect` | `Which input to send on, 0 is the top one` |
| `operationPort.selectedValue` | `The selected value` |
| `operationInvalid.noSuchInput` | `No input with this number` |
| `operationCarry` | `Carry`: the caption of the `HA` / `FA` carry row, as `operationRemainder` is DIV's |

Reused keys: `operationPort.value`, `result`, `firstValue`, `secondValue`, and the menu labels
`operationsMenu.logic` / `.bits`.

- Port labels stay raw strings: `A` .. `F`, `CIN`, `0` .. `5`, `SEL`.
- The icons add no key: each is `aria-hidden`, and the text beside it (the entry's name, the button's
  label) is its accessible text.
- The chips show `tools.words.nodes.operations.<id>`, the mnemonic.
- The copy text's `Carry:` is built in the model, in English, as the flag lines are (`FLAG_COPY_WORDS`,
  `model.ts:557-561`).

---

## 9. Implementation

### Files

| Step | Files |
| --- | --- |
| stored form | `src-shared/typescript/format/words/schema.ts` (`known`), `src-shared/typescript/domain/blocks.ts` (`BitOperations`), the fixture and its README row, `DOCUMENT_V2.md` (the wording above) |
| model | `tools/words/node-types/operation/operations.ts` (the six functions); `model.ts` (`hasDynamicInputs`, `receiverPorts`, ports, tooltips, `detail` for the carry row, `invalidPorts` for `mux`, the `inputCount` clamp, copy text); `palette.ts` (the Logic entries and icons) |
| body | `nodes/operator/gate-icon.tsx` (new); `operator-node.tsx` (the corner `span`, the carry row and its anchor ref, MUX's minimum height); `operator-node.module.scss` (the corner class). Nothing else in the body changes |
| export | no code ([Implementation form](#implementation-form-and-the-export)) |
| menus | `src-app/ui/menu/types.ts`, `menu-item.tsx`, `menu.module.scss` (the symbol column and the chip); `node-types/types.ts`, `palette.ts` (`icon` on entries); `sheets/calculator-sheet/palette-menu.tsx` |
| lists | none: it is one kind |
| text | `i18n/languages/en/tools/words.ts` ([i18n](#8-i18n)) |
| spec | this file, and the links in OPERATION.md |

### Pure functions and their tests

Each formula is tested against an **independent reference**: a per-bit loop over the operands' bits,
written out as booleans rather than with the BigInt operator the code uses.

| Function | Reference and properties |
| --- | --- |
| `nand`, `nor`, `xnor` | per bit: `!(all set)`, `!(any set)`, `count of set bits is even`. 2 to 6 operands; widths 1, 8, 16, 64 and 1024, and mixed widths (zero widening in the high bits, the `0xFFF0` example). Fewer than two operands give `null`; the result is unsigned. Also checked against the existing functions: `nand = not(and)`, and so on |
| `halfAdder` | the per-bit truth table; `A + B = S + 2C` as exact integers at every width above, with random and edge patterns (all zeros, all ones, alternating); either operand missing gives `null` |
| `fullAdder` | the per-bit truth table (8 rows); `A + B + CIN = S + 2C`; a 1-bit `CIN` on wider operands touches bit 0 only; any operand missing gives `null` |
| `mux` | picks input `i` for every `i < n`, with `n` from 2 to 6. The output keeps the input's width and sign (a signed 1024-bit input comes out signed 1024-bit). SEL at 1, 8 and 1024 bits is read unsigned (`0xFF` at 8 bits is 255, so it is invalid on a 6-input mux). `i ≥ n` is invalid; a missing selected input gives `null`; missing unselected inputs do not matter |
| ports | per id: receivers, labels, tooltip keys, positions; `select` comes after the data ports; `carry-out` is anchored; `inputCount` is clamped |
| `invalidPorts` | a `mux` with an out-of-range index marks `select` only |
| copy text | two lines for `HA` / `FA`, one for `MUX`, `null` with no value |
| codec | the fixture, as in [Fixtures](#fixtures) |
| menus | `entriesOf` carries `icon`; an entry with a `nameKey` renders a symbol and a name |

### Browser checks

Chrome Beta, a scratch profile, the agent's own dev server (task 76's wrapper config, so the user's :5173
stays untouched).

1. **Nothing moves.** Take one document with every gate and shift (AND / OR / XOR at 2, 4 and 6 inputs;
   NOT; the three shifts; ROL and ROR with their rows; 1-, 8- and 1024-bit values). For every node, compare
   the size and each `[data-point-id]`'s screen rect with `master`'s, and take a side-by-side screenshot
   per node (task 73 F5's method). Both spinner buttons must be present and work.
2. **The corner icon.** Check its clearance to every leaf box at 2 and 6 inputs and at 1, 8 and 1024 bits
   (the longest decimal), with the header hovered. Its `offsetParent` must be BaseNode's `.container`.
3. **Truth tables.** Wire two Switches into each of the seven gates, each into an LED, and screenshot all
   four Switch combinations; toggle a 6-input NAND through its inputs. Run `HA` and `FA` through all rows
   with LEDs on S and C, and `MUX` with a Switch on SEL. Check the MUX dot pitch at 6 data inputs.
4. **Export.** Export the check sheet as SVG and PNG and compare with the screen per node. The icons must
   carry `opacity="0.6"` and `stroke-opacity="0.75"`, with no `var(` and no `class=` inside them.
5. **Menus and toolbar.**
   - All five menus open; every chip fits the 73 px column; the names line up.
   - A click adds the node, and dragging a button opens its menu at the drop point.
   - The toolbar is unchanged: `Logic` and `Bits` are text only, bar 1 unchanged (334.5 px measured).
6. **A 2.0 build reading a 4.1 file.** Build `v2.0.0` from `git archive` in the scratchpad (task 76's
   method) and open the fixture. Expect six frames named `operation.<id>`, the LEDs fed by them at `?`,
   nothing refused, and, after a 2.0 save, every node and edge back unchanged.
7. **`minSize`** stays 360 x 146 for the operation kind, since the icon changes nothing. The MUX at 6 data
   inputs is measured.

### Help and docs

- `docs/en/app/tools/words/about.md:9`: add the gates and the three composites to the calculator line.
- `src-vscode/README.md:14-15`: the same.
- OPERATION.md: "Logic" and "The palette" link here.
- DOCUMENT_V2.md: the wording in [Format](#7-format).
- EXPORT.md: the "inline `<svg>` (icons)" row reads "(icons, the gate icons)".
- NODE_KINDS.md: its palette table still says `operation` is "one button per entry" (stale since task 72);
  update it with the menus and the symbol column.

### Tasks

| # | Task | Size | Contents |
| --- | --- | --- | --- |
| 1 | **NAND, NOR, XNOR** | S | the ids, functions and tests, ports, i18n, the Logic menu entries (text for now), the gate part of the fixture, DOCUMENT_V2.md; browser checks 3 (gates) and 6 |
| 2 | **Corner icons** | S | `gate-icon.tsx` for the gates, shifts and rotates; the corner `span` on those nodes; browser checks 1, 2 and 4 |
| 3 | **Menus and toolbar** | M | the menu's symbol column and chip, `icon` on palette entries; browser check 5 |
| 4 | **Composites** | M | `half-adder`, `full-adder`, `mux`: functions with the identity tests, ports, the anchored carry row, MUX's height, their icons, copy text, the composite part of the fixture; browser checks 3 (composites), 4 and 6 again; the help and docs lines |

Order: 1, 2, 3, 4. Task 3 uses task 2's icons, and task 4 uses both. Task 1 is useful on its own, and a
phase that tightens can stop after any task.

---

## Not in 4.1

| | Why |
| --- | --- |
| BUF | `UNSIGNED` computes it (decided 2026-11-05) |
| A gate drawing in the body, with pins | it moved the junction points (decided 2026-11-05); the symbol is the corner icon |
| Per-input invert (bubbles on inputs) | a stored invert on a known id changes an older build's result silently (OPERATION.md) |
| IEC symbols, or a style setting | ANSI only (decided 2026-11-05) |
| Decoder, demultiplexer, comparator, encoder, latches, flip-flops | see [In or out of 4.1](#in-or-out-of-41) |
| Icons in the Math, Compare and Width menus | they keep their mnemonics, in chips (decided 2026-11-05) |
| User-made groups | spec 3; see [What this leaves open](#what-this-leaves-open-for-user-made-groups-spec-3) |
| Clamping `inputCount` in the reader (today `optional(number())`) | the model clamps it; a schema change would refuse files that 2.0 accepts |
