# Gates, Gate Drawings and Composites

Status: Proposed (awaiting approval). Spec 2 of Phase H (`calculator-math-and-logic.md`, "Order" step 2),
for 4.1.0. It builds on [Operation Nodes](OPERATION.md) (spec 1, approved 2026-11-03) and changes none of
its decisions.

This spec adds three things to the `operation` kind:

| | Today (4.1 master) | This spec |
| --- | --- | --- |
| Gates | AND, OR, XOR (2 to 6 inputs), NOT | + NAND, NOR, XNOR (2 to 6 inputs); BUF recommended out |
| Gate bodies | header label, `A`..`F` dots, the value, a `- +` spinner at the top left | the gate's symbol drawn beside the value, each input dot on a drawn pin, the input count as an option row |
| Logic and Bits menus | `AND  And`, `<<  Shift left` | a symbol column (the gate drawing, a shift or rotate icon, or the mnemonic) and the name |
| Composites | none | half adder `HA`, full adder `FA`, multiplexer `MUX` |
| Format | 34 operation ids | 40 operation ids; no new field, no new type |

Every addition is a new value of the stored `operation` field, so a build that does not know it keeps the
node whole and computes nothing through it ([Format](#7-format)). The drawings and icons are display only:
they change no stored field and no value.

The visual proposals (screenshots of the drawings in the running app, the menus, the export) are in the
task 79 report.

---

## 1. Rules this spec inherits

From spec 1 and the user's later decisions, none reopened here:

- **Gates are unsigned**, even with signed operands (OPERATION.md, "Logic"). Every gate result below
  is unsigned.
- **Logic widens by zeros** to the widest connected operand, as 2.0 does (OPERATION.md, "Width").
- **A gate ignores unconnected inputs** and needs two connected ones (OPERATION.md, "What 2.0 does
  today").
- **No per-input invert on a known id.** OPERATION.md's warning: a stored invert on a gate 2.0 knows is
  dropped by a 2.0 build, which then computes another number with nothing on screen. This spec stores no
  invert anywhere. Inversion exists only as new ids (NAND, NOR, XNOR), which 2.0 keeps opaque.
- **Header labels are upper-case mnemonics** (the user, 2026-11-04): `NAND`, `NOR`, `XNOR`, `HA`, `FA`,
  `MUX`.
- **Labels are not translated** (OPERATION.md): port labels are raw ASCII marks; tooltips are the
  translated half.
- **UI** (the user's reviews of tasks 73-78): options sit in one right-aligned column under the value;
  text uses Joy `text-primary` / `text-tertiary`, never `--calculator-node-text-color`; controls at
  their normal size; existing components reused; a port tied to something drawn uses the anchor
  system; the export draws what the screen shows.

---

## 2. The new gates

### NAND, NOR, XNOR

| Stored id | Label | Name (menu) | Inputs | Formula | Width | Sign |
| --- | --- | --- | --- | --- | --- | --- |
| `bitwise-nand` | `NAND` | `Nand` | 2 to 6, `inputCount` | `~(A & B & ...)` | widest connected input | unsigned |
| `bitwise-nor` | `NOR` | `Nor` | 2 to 6, `inputCount` | `~(A \| B \| ...)` | widest connected input | unsigned |
| `bitwise-xnor` | `XNOR` | `Xnor` | 2 to 6, `inputCount` | `~(A ^ B ^ ...)` | widest connected input | unsigned |

- **Each is the complement of its 2.0 partner,** masked to the width: `NAND = NOT(AND)` with the same
  widening, the same inputs and the same empty state. In code, one line each:
  `bitwiseNot(logicGate(combine, inputs))` (`node-types/operation/operations.ts`), `null` when
  `logicGate` is `null`.
- **Zero widening shows in the high bits.** NAND of an 8-bit `0x0F` and a 16-bit `0x00FF` is `0xFFF0`:
  the AND is `0x000F` at 16 bits, and its complement sets the high byte. That is what "complement of the
  AND" means at mixed widths, and the tooltip-free consequence of OPERATION.md's zero-widening rule.
- **XNOR with more than two inputs is "an even number of ones".** It is the complement of the
  multi-input XOR, which 2.0 already defines as the running `^` (an odd number of ones). Per bit: the
  result bit is 1 when an even number of the inputs have that bit set. This is the reading of a chained
  XOR followed by an inverter, and of IEEE 91's `=1` complemented; the other reading ("all inputs
  equal") is not offered. The help text says it in one sentence.
- **Ports:** `input-a` .. `input-f` labelled `A` .. `F` (unchanged from AND/OR/XOR), tooltip `Value`
  (`operationPort.value`); `output`, tooltip `Result` (`operationPort.result`). No flags.
- **Empty and invalid:** fewer than two connected inputs give no value and the body shows `?`, no dot red
  (the 2.0 rule). There is no invalid state: every pattern has an answer.
- **The input count** is 2 when created (`create()` writes `inputCount: 2`, as for AND), and the
  stepper offers 2 to 6.

`hasDynamicInputs` (`node-types/operation/model.ts:50-56`) gains the three ids, so their receivers, the
stepper and `setInputCount`'s edge pruning (`stores/document/calculator-sheet.ts:126-145`) work as they
do for AND.

### NOT already exists

`bitwise-not` stays as it is: one input `A`, `~A` at A's width, unsigned. It gets the drawing
([Gate drawings](#3-gate-drawings)) and nothing else.

### BUF: recommended out

A buffer is `A` unchanged. In this calculator it would be:

| | A BUF node | What exists |
| --- | --- | --- |
| the value | A's pattern at A's width, **unsigned** (gates are unsigned) | `as-unsigned` (`UNSIGNED`) computes exactly this |
| on a signed A | reads differently from A, so it is not "a wire" either | the same `UNSIGNED` |
| electrical meaning (drive, delay, isolation) | none: values have no strength and no time | none |
| a stored id | permanent: every later build must keep it | none |

So a BUF is `UNSIGNED` with a triangle on it. **Recommendation: leave it out** (open question 1). If the
user wants it for teaching sheets, it is fully specified here so no design is left: id `bitwise-buffer`,
label `BUF`, name `Buffer`, one input `A` (tooltip `Value`), `output` (tooltip `Result`), A's width,
unsigned, no value without A, the triangle drawing without a bubble, the same Logic menu entry shape, and
one row in each table of [Format](#7-format) and [i18n](#8-i18n).

---

## 3. Gate drawings

### Symbol style: ANSI/IEEE distinctive shapes

| | ANSI/IEEE 91 distinctive shapes (recommended) | IEC 60617 rectangles (`&`, `≥1`, `=1`, `1`) | A setting |
| --- | --- | --- | --- |
| what tells two gates apart | the outline itself | a 12 px glyph inside identical boxes | either |
| at 25% zoom (measured, screenshot `79-gallery.png` row 6, `79-node-sheet-25.png`) | AND, OR and XOR still differ by shape, where the header text is already unreadable | eight identical boxes | |
| next to the header label | adds what the label cannot: a shape | repeats the label as a glyph | |
| glyphs | none: paths only | `≥` and `=1` as text; the export walker does not embed a font for text inside an inline SVG, so they must be paths | |
| who reads it | textbooks, simulators (Logisim's default), most courses | DIN/IEC readers, much of European industry | both |
| cost | one set of drawings | one set of drawings | two sets of drawings and icons, a settings row, twice the browser checks |

**Recommendation: ANSI distinctive shapes, no setting in 4.1** (open question 2). The drawing component
takes the style as a prop from the start, so IEC can be added later without touching the body.

**If a setting is wanted,** it is a viewing preference, so it lives in the **app settings**
(`stores/words-settings.ts`, beside `dragLock`), not in the document and not on the node:

- **not the document:** two people opening the same file would see two drawings for one reason or
  another, and a 2.0 build drops unknown sheet fields anyway (DOCUMENT_V2.md, "Unknown fields");
- **not the node:** mixing styles on one sheet has no use, and a per-node field would be a stored field
  on an id 2.0 knows (AND), which is the kind of field spec 1 warns about (harmless here, since a style
  changes no value, but pointless).

The export shows **what the screen shows**: the style set when the user exports.

### The symbol beside the value

Three placements were weighed; each was built in the running app (task 79 report, screenshots):

| | A. symbol in the body, beside the value (recommended) | B. symbol above the value | C. symbol in place of the header label |
| --- | --- | --- | --- |
| pins line up with the dots | yes, anchored | yes, anchored | no: the header has no ports |
| the output | its dot rides the value it carries, at the drawing's output height | the drawing's output stub ends far from the dot (the value is below) | unchanged |
| 1-bit, 2 inputs (measured) | 360 x 183 | 360 x 220 | 360 x 146 |
| 6 inputs (measured) | 360 x 203 | 360 x 285 | 360 x 146, dots crowded as today |
| a value of 32 bits or more | **486 px wide** (the value view is 320 px wide from 32 bits, `getWidthFromBits`, `ui/compact-number/shared/utils.ts:165-168`) | 360 wide | 360 wide |
| the reading | inputs, gate, value, output dot on one line | a gate on a band, a readout under it | a label with an icon |

**Recommendation: A** (open question 3). It is the only one where the drawing is a schematic: wires come
in on the pins, the gate's output points at the value, and the output dot sits on the value's line. B pays
37 to 82 px of height and leaves the drawn output pointing at nothing. C is cheap, but the user asked for
gates drawn as symbols with their ports on the pins, which C cannot do.

A's cost is the width from 32 bits up: a gate node grows from 360 to 486 px when its value reaches 32 bits,
as the Number node already grows with its value. The common gate cases, 1-bit with Switches and 8-bit
masks, stay 360 wide.

```
  1-bit AND, Switches in, LED out            8-bit AND
  +====================================+     +====================================+
  |               AND                  |     |               AND                  |
  |                                    |     |                                    |
  |o A ---|‾‾‾\                1       |     |o A ---|‾‾‾\               36       |
  |o B ---|___/---       1 BIT|UNSIGNED  o|  |o B ---|___/---      8 BIT|UNSIGNED  o|
  |                          o         |     |                   oo●oo●oo         |
  |                   Inputs  - 2 +    |     |                   Inputs  - 2 +    |
  +====================================+     +====================================+
   360 x 183; the dots are on the pins,      360 x 183, the same body; the value is
   the output dot on the value's line        the 2.0 CompactNumberView, unchanged

  6-input OR                                  1024-bit AND
  +====================================+     +==============================================+
  |               OR                   |     |                     AND                      |
  |o A ---|                            |     |                                   20         |
  |o B ---|                            |     |                         1024 BIT | UNSIGNED   |
  |o C ---|‾‾‾\         1              |     |                    oooooooooooooooooooooooo  |
  |o D ---|   /---  1 BIT|UNSIGNED   o |     |o A ---|‾‾‾\         oooooooooooooooooooooooo  |
  |o E ---|___/          ●             |     |o B ---|___/---      oooooooooooooooooooooo   o|
  |o F ---|                            |     |                     oooooooooooooooooooo●o●  |
  |                   Inputs  - 6 +    |     |                          Inputs  - 2 +       |
  +====================================+     +==============================================+
   360 x 203: past 3 inputs the back of       486 x 545: the drawing is centred on the value,
   the shape is extended (IEEE 91), the       so the pins sit at the grid's middle, and the
   body keeps its size; pins 20 px apart      output dot on the value's middle
```

The body, top to bottom:

- **Header:** the label, unchanged (`tools.words.nodes.operations.<id>`).
- **The row:** the drawing column on the left, then the value (`CompactNumberView`, exactly as today),
  vertically centred on each other (`align-items: center`). The column starts 26 px from the left edge,
  so the `A` .. `F` labels keep the place `ConnectionDot` gives them (`radius + 8` px from the dot,
  `ui/connection-dot.tsx`) and each pin starts just after its letter.
- **Option rows** under the value, right-aligned (the F7 column): **`Inputs  - n +`** on the gates with
  an input count, and the rows a node already has. The 2.0 spinner at the top left
  (`DynamicConnectionSpinner`, its only user `nodes/operator/operator-node.tsx:260-265`) is removed: at 6
  inputs the top pins reach the corner it occupies, and the user's rule puts node options in the column.
  The row reuses the amount stepper's look (`AmountStepper`, `operator-node.tsx:69-129`: `ButtonGroup`,
  `IconButton`s, the number in `text-primary`), generalised into one stepper with a range, so the two
  rows look the same.
- **No value:** `?` in the value's place, as today; the drawing stays.

### Ports and pins

- **Pin pitch 20 px**, centred on the drawing's middle: pin `i` of `n` is at
  `(i - (n - 1) / 2) × 20` px from the centre. 2 inputs are 20 px apart, 6 inputs span 100 px. (2.0
  spreads 6 dots over 60% of the body, about 14 px apart.)
- **The gate body is 50 px tall** whatever the count. Up to 3 inputs fit inside it; from 4, the back of
  the shape is extended by a straight line 5 px past the outer pins, the IEEE 91 form for more inputs,
  so the gate does not grow into a 100 px shape.
- **Each input dot is anchored to its pin:** `positionMode: 'anchor'`, `anchorId: 'pin-<i>'`,
  `anchorAlign: null` (the dot stays on the left edge), `anchorVerticalAlign: 'center'`. The anchor
  element is the pin itself, one `<line>` per pin: its bounding box has no height, so its centre is the
  pin's `y`. The relative `y` that 2.0 uses stays as the fallback before the first measure, as the flag
  ports do (`node-types/operation/model.ts:304-319`).
- **The output dot is anchored to the value** (`anchorId: 'value'`, the value display element): the value
  is what the output carries, the same rule as F7's flag rows. With the row centred, that is also the
  drawing's output height. The drawing's own output stub is short and stops before the value.
- **Inversion bubble** on NAND, NOR, XNOR and NOT: a circle of radius 5 at the output tip, unfilled (the
  body shows through). **No input bubbles:** there is no per-input invert ([Rules](#1-rules-this-spec-inherits)).
- **Port labels and tooltips are unchanged:** `A` .. `F`, `Value`, `Result`. Spec 1's label rule
  (letters where the order does not matter) still holds; the letter sits between the dot and its pin.

Built and measured in the running app with the engine's real anchor code: the dots land on the pins and
the wires follow, at 2 and 6 inputs and at 1 and 1024 bits (`79-node-sheet-100.png`).

One type changes: `anchorRefs` (`BaseNode` props, `nodes/base/base-node.tsx:28`, and the engine's
`AnchorRefs`, `engine/calculator-engine.ts:54`) is a map of `RefObject<HTMLElement>`; it becomes `RefObject<Element>`, because a pin is an
SVG element. The engine reads only `getBoundingClientRect()` (`engine/calculator-engine.ts:410-432`),
which every element has.

### Geometry

All sizes in world px (CSS px at 100% zoom):

| Part | Size |
| --- | --- |
| AND / NAND body | flat back, straight top and bottom to the middle, a half circle: 50 wide, 50 tall |
| OR / NOR body | concave back, curved sides meeting in a point: 55 wide |
| XOR / XNOR | the OR body moved 7.5 px right, with a second back curve at the left: 62.5 wide |
| NOT | a triangle 40 tall, 35 wide |
| bubble | radius 5 |
| input pins | from the label to the back (they end on the curve for OR and XOR); 17.5 px |
| output stub | 12.5 px past the tip or the bubble |
| stroke | 2.5, round caps and joins |

### Colour and theme

The drawing takes its colours from the node, through two CSS properties on its root `<svg>`:

- `color: var(--joy-palette-text-secondary)`: every stroke is `currentColor`. Measured `#CDD7E1` on the
  body `#1e293b`, about 10:1.
- `fill: var(--calculator-node-accent-color)`: the gate's body is filled with the node's own accent (the
  header's colour, `#505ceb` for operations) at `fill-opacity="0.35"`, so the shape is tinted with its
  kind's colour and the outline stays readable. The accent alone as the outline was tried and is weaker:
  `#505ceb` on the body is about 2.8:1 (`79-gallery.png`, row 3).

Both are tokens the node already sets (`useNodeColors`, `nodes/use-node-colors.ts`, and Joy's palette), so
the drawing follows the theme the way the header does. No hex value is written in the component. The
light values in `src-shared/config/theme/colors.json` are `#fff` for every node accent, so there is no
light calculator theme to design against today; the drawing follows whichever one exists.

### Which nodes get a drawing

**The seven gates and the three composites.** The other operations keep the text body: there is no
standard symbol for a rotate, a count or a sign change, and an invented one would be a puzzle where the
mnemonic header already reads well. The arithmetic and compare headers moved from symbols to mnemonics on
the user's decision (F6, 2026-11-04), which argues against putting symbols back as drawings.

### Implementation form, and the export

One React component, `nodes/operator/gate-drawing.tsx`: `GateDrawing({ gate, inputs, size, pinRefs })`,
returning an inline `<svg>`. `size` is `'node'` or `'icon'` (the menu icon,
[Menu icons](#4-menu-icons)); `pinRefs` gives the anchors. The composites' drawings are in the same file.

**The export draws it with no export code.** Traced through the walker:

- `walk` meets an `SVGSVGElement` and calls `pushIcon` without walking its children
  (`export/measure-scene.ts:519-520`);
- `pushIcon` serialises the children as they are, replaces `currentColor` with the computed `color`, and
  keeps the root's computed `fill` and `stroke` and its `viewBox` (`measure-scene.ts:412-431`);
- `renderIcon` writes a nested `<svg>` at the measured rect with those paints (`export/render-svg.ts:346-356`).

Checked in the browser with the app's own `exportCalculatorSheet`: the exported AND body is
`fill="#505ceb"`, strokes `#cdd7e1`, `fill-opacity="0.35"` kept, and the exported PNG matches the screen,
dots and wires included (`79-export-crop.png`, `79-export.svg`).

That walker sets the rules the component must keep:

1. strokes are `currentColor`; the body fill comes from the root's CSS `fill`, and per-shape differences
   are attributes (`fill-opacity`, `fill="none"`);
2. stroke width, caps and joins are **attributes on a child `<g>`**: the root's own attributes are not
   copied, `renderIcon` writes its own root;
3. no CSS classes and no `var()` inside the drawing: the copied children carry no stylesheet;
4. no `<text>`: fonts are embedded only for text the walker measures as text, so an IEC glyph would be a
   path;
5. a `viewBox` on the root, and no `vector-effect` ([Size and zoom](#size-and-zoom)).

### Size and zoom

Strokes **scale with the world**, like node borders and wires: 2.5 px at 100%, 0.6 px at 25%. A
non-scaling stroke would keep 2.5 screen px at every zoom, turning the 5 px gate at 10% into a blob of
ink, and would make the exported file's line weight depend on the viewer's zoom.

Measured in the app (`79-node-sheet-100.png`, `79-node-sheet-25.png`, `79-node-sheet-10.png`): at 100%
everything reads; at 25% the header text no longer does, but AND and OR are still told apart by their
shapes; at 10%, the minimum zoom (`MIN_ZOOM`, `engine/calculator-engine.ts:77`), every node is a coloured
block and the drawing is too. The drawing is the part of a gate that survives zooming out longest.

---

## 4. Menu icons

The user asked (2026-11-03) for the gate shapes in the Logic menu and icons for the shifts and rotates in
the Bits menu.

### The entry: a symbol column, then the name

```
  ( Logic )                              ( Bits )
  +==========================+           +==============================+
  | [AND shape]   And        |           | [<< icon]   Shift left       |
  | [OR shape]    Or         |           | [>> icon]   Shift right      |
  | [XOR shape]   Xor        |           | [>>> icon]  Shift right, zeros|
  | [NOT shape]   Not        |           | [ROL icon]  Rotate left      |
  | [NAND shape]  Nand       |           | [ROR icon]  Rotate right     |
  | [NOR shape]   Nor        |           |  POPCNT     Pop count        |
  | [XNOR shape]  Xnor       |           |  CLZ        Leading zeros    |
  |--------------------------|           |  CTZ        Trailing zeros   |
  | [HA block]    Half adder |           |  MSB        Highest bit      |
  | [FA block]    Full adder |           |  PARITY     Parity           |
  | [MUX shape]   Multiplexer|           |  BIT        Bit test         |
  +==========================+           +==============================+
```

Every palette entry with a name gets two columns: a **symbol column** of one width per menu, holding the
icon or, for an entry without one, the mnemonic; then the **name**. So the icon replaces the symbol text,
which is what the user's note asked, and the names line up in every menu, which spec 1 could not do with
one string ("The columns of symbols do not line up", OPERATION.md, "An entry shows its symbol and its
name").

- **Icon + name, not icon + mnemonic + name** (recommended; both built, `79-menu-logic-2x.png` and
  `79-menu-logic-mnemonic.png`, open question 4). For a gate the mnemonic and the name are the same word
  (`AND  And`), and for a shift the icon says what `<<` said. The header still shows the mnemonic once the
  node is placed.
- **A mnemonic in the column** is 11 px, weight 600, `text-tertiary`: the chip style of the node's own
  `1 BIT | UNSIGNED` label.
- **The Logic menu** holds the seven gates, a divider, then the three composites.
- **Math, Compare and Width keep text** (recommended, open question 5): their headers are mnemonics by the
  user's decision (F6 and 2026-11-04) precisely because `+ - * / = < <=` were replaced; an icon for
  `MOD`, `SEXT` or `LE` would bring back a symbol nobody asked for. They get the aligned column for free.

### The icons

- **Gates and composites:** `GateDrawing` with `size="icon"`: the same paths at 0.4 of the node size, about 22 px tall,
  pins shortened to 7.5 px, stroke 3 in drawing units (1.5 px on screen), colours as on the node.
- **Shifts and rotates:** a 28 x 20 icon each, three bit cells under an arrow; the cell that enters says
  what the operation fills with:

| Entry | Icon |
| --- | --- |
| `<<` Shift left | arrow to the left; the right cell **hollow** (a zero comes in) |
| `>>` Shift right | arrow to the right; the left cell **filled** (a copy of the sign bit comes in) |
| `>>>` Shift right, zeros | arrow to the right; the left cell **hollow** |
| `ROL` Rotate left | an arrow leaving the left end, over the top, into the right end |
| `ROR` Rotate right | the mirror |

Built and shown in the real menu (`79-menu-bits-2x.png`).

### The toolbar buttons stay text

`Logic` and `Bits` get no icon (recommended, open question 6). The other eleven buttons are text; an icon
on two of them makes them look like a different kind of button, and bar 1's width was measured to the
pixel in spec 1 ("Why the five menus stay on bar 1"). The drag overlay keeps showing the button's label.

### Accessible names

No entry loses its text: the name stays, and it is the entry's accessible text; the icon is
`aria-hidden="true"`. (Menu items render as plain `div`s with no role today, `src-app/ui/menu/menu-item.tsx:117-124`;
giving them `role="menuitem"` is a follow-up for the whole menu, not this spec.) Should the user choose
icon-only entries instead, the entry needs `aria-label` = the name, which is the same key.

### What changes in code

| Where | Change |
| --- | --- |
| `MenuItemProps` (`src-app/ui/menu/types.ts:19-29`) | `symbol?: ReactNode` and `symbolWidth?: number`; `menu-item.tsx` draws the column before the label when present. `label` stays a string (it is the submenu path key, `menu-item.tsx:20`) |
| `PaletteItem` / `PaletteEntry` (`node-types/types.ts`, `node-types/palette.ts:12-25`) | `icon?: ComponentType` beside `nameKey`, carried by `entriesOf` |
| `palette-menu.tsx:63-69` | an entry with a `nameKey` renders `symbol` = its icon, or `t(labelKey)`, and `label` = `t(nameKey)`; the menu's `symbolWidth` is its widest symbol |
| operation `definition.ts` | `icon` on the gates, the composites, the shifts and the rotates |

---

## 5. Built-in composites

### In or out of 4.1

| Composite | 4.1 | Why |
| --- | --- | --- |
| Half adder | **in** | the first composite every course draws; with two Switches and two LEDs it is a complete lesson |
| Full adder | **in** | the half adder's partner; chained, it builds a ripple adder on a sheet |
| Multiplexer | **in** | useful beyond teaching: pick one of several values by a Switch or a computed index |
| Decoder | out | an n-bit input has 2^n outputs, and the widths a value can have are 1 and 8 to 1024, so there is no 2-bit input to decode: an 8-bit select means 256 outputs. The one-hot form, one output holding `1 << n`, is `<<` with its amount port, which exists |
| Demultiplexer | out | the decoder's problem plus a data input; little demand |
| Comparator (`A<B`, `A=B`, `A>B` outputs) | out | `LT`, `EQ` and `LE` exist (spec 1); a three-output node adds a body and no capability |
| Encoder, priority encoder | out | `MSB` (`highest-bit`) is the priority encoder |
| Latches, flip-flops, counters | out | they need state and feedback, and the graph refuses loops (GRAPH.md, "Values": nodes in a loop carry no value) |
| BUF | see [BUF](#buf-recommended-out) | |

### What a composite is in the model

**An `operation` id, not a new type.**

| | `operation` ids (recommended) | a new type, `composite` |
| --- | --- | --- |
| stored | `operation: "half-adder"` | `type: "composite", composite: "half-adder"`, a `NODE_SUBTYPES` entry, `KNOWN_NODE_TYPES` |
| 2.0 reads it | unknown operation: opaque, kept whole | unknown type: opaque, kept whole |
| code | three rows in the operations table, the operator node's body | a schema, a serializer case, a domain type, a model, a component, a more menu, a colour token (NODE_KINDS.md, "A new **type**") |
| the palette | the Logic menu (a palette entry's group is independent of its kind anyway) | the same |
| left for spec 3 | the `type` space is untouched for user groups | spends a type name next to the one user groups will need |

The plan's "each is a node kind like any other, computed directly, with its own drawing" holds either way;
the composites fit the operation kind because everything they need already exists there.

**Several outputs** are not new: a node's `compute` returns one value per port, and the graph keeps values
per port (GRAPH.md, "Values"; the flag ports and the selectors already do it). What a second output needs
is a place in the body, and that exists too: DIV's `REMAINDER` row (`NodeKindModel.detail`,
`node-types/operation/model.ts:452-458`, drawn at `operator-node.tsx:281-295`). A half adder's carry is
shown the same way, as a `Carry` row under the sum, and its port is **anchored to that row**, as F7 anchors
a flag port to its option row. `value()` stays the main output (`output`); `detail()` returns the carry
port's value for `HA` and `FA`.

### Width: bitwise, at any width (recommended)

A half or full adder here works **on every bit at once**, like the gates:

- `HA`: `S = A ^ B`, `C = A & B`;
- `FA`: `S = A ^ B ^ CIN`, `C = (A & B) | (A & CIN) | (B & CIN)`;

at the widest connected input's width, zero widening, unsigned. At 1 bit (Switches) that is the textbook
part. At N bits it is N adders side by side with their carries **not** passed along: `C` holds each bit's
carry into the bit above. Nothing is lost, and the tests assert it at every width:

> `A + B = S + 2·C` for `HA`, and `A + B + CIN = S + 2·C` for `FA`, as exact integers.

So `HA` of 8-bit `3` and `1` is `S = 2`, `C = 1`, and `2 + 2·1 = 4`. This is how `ADD` with Carry (spec 1,
T2) differs: `ADD` propagates the carries and shows `4`; `HA` shows one step of the addition. The `FA` at
N bits is the carry-save adder hardware uses inside multipliers.

| | Bitwise, any width (recommended) | 1-bit only |
| --- | --- | --- |
| a 1-bit sheet (Switches) | the textbook adder | the same |
| an 8-bit input | N adders, carries kept per bit, `A + B = S + 2C` | invalid: red dot, "takes one bit" |
| an invalid state | none | one more, and a Number can never feed it (Numbers are 8 bits or more) |
| matches the gates | yes: gates are bitwise at any width | no |

Open question 7.

### Half adder `HA`

| | |
| --- | --- |
| Stored id | `half-adder` |
| Label, name | `HA`, `Half adder` |
| Receivers | `input-a` `A`, tooltip `First value`; `input-b` `B`, tooltip `Second value` (the existing `operationPort.firstValue`, `secondValue`) |
| Transmitters | `output`, the sum, tooltip `Sum of each bit, carries left out`; `carry-out`, the carry row's dot, tooltip `Carry of each bit, into the bit above` |
| Formula | `S = A ^ B`, `C = A & B`, masked to the width |
| Width, sign | widest of A and B, zero widening; both outputs unsigned |
| Empty | either input unconnected: no value on either output, `?` (both inputs are required, the 2.0 rule) |
| Invalid | none |
| Copy text | `Value: <S>` then `Carry: <C>` (the flag line's shape) |

```
  +====================================+
  |                HA                  |
  |              +----+          1     |
  |o A ----------|    |---  1 BIT|UNSIGNED  o   <- output (S)
  |o B ----------| Σ  |---       ●     |
  |              +----+     Carry  0   o   <- carry-out, anchored to the row
  +====================================+
   the block: a box with a Σ drawn as a path; A and B on its pins
```

### Full adder `FA`

| | |
| --- | --- |
| Stored id | `full-adder` |
| Label, name | `FA`, `Full adder` |
| Receivers | `input-a` `A`, `input-b` `B` (as `HA`); `carry-in` `CIN`, tooltip `Carry into each bit` |
| Transmitters | `output` (S), `carry-out` (C), as `HA` |
| Formula | `S = A ^ B ^ CIN`, `C = majority(A, B, CIN)` per bit |
| Width, sign | widest of the three, zero widening; unsigned. A 1-bit `CIN` on an 8-bit adder carries into bit 0 only, which is what a carry-in is |
| Empty | any of the three unconnected: no value. A first stage's carry-in is a Switch left Off, never a silent 0 |
| Invalid | none |
| Copy text | as `HA` |

`CIN` is a word label because it is a role, not one of two symmetric values (spec 1's label rule). It is
three letters, inside the 40 px every short label gets (OPERATION.md, "The labels fit").

### Multiplexer `MUX`

| | |
| --- | --- |
| Stored id | `mux` |
| Label, name | `MUX`, `Multiplexer` |
| Receivers | data `input-a` .. `input-f`, the first `inputCount` (2 to 6, created 2), **labelled `0` .. `5`**, tooltip `Sent on when SEL picks this input`; `select`, labelled `SEL`, tooltip `Which input to send on, 0 is the top one`, the lowest dot on the left edge |
| Transmitter | `output`, tooltip `The selected value` |
| Formula | `i` = SEL read as an unsigned integer at its own width; the output is data input `i`, unchanged |
| Width, sign | the selected input's own width and sign: a multiplexer routes a value, it does not compute one, so it is not a gate and the "gates are unsigned" rule does not apply |
| Empty | SEL unconnected, or input `i` unconnected or valueless: no value, `?`. The inputs SEL does not pick may be unconnected |
| Invalid | `i ≥ inputCount`: SEL's dot red, tooltip `No input with this number`, no value |
| Copy text | `Value: <v>` |

The data labels are digits because SEL picks by number: a Switch On picks the input labelled `1`. SEL is
**a value, not select lines**: lines need `log2 n` one-bit ports and an order convention, and a value lets
a Switch drive a 2-input MUX and a Number or any computed index drive the rest. A 4-input MUX driven by two
Switches is built as two 2-input MUXes and a third, the classic tree; there is no node that packs 1-bit
values into a 2-bit one, and no 2-bit width to pack into. `inputCount` uses the AND stepper's range,
2 to 6; a count that is not a power of two costs nothing when the select is a number.

```
  +====================================+
  |               MUX                  |
  |o 0  -----|\                        |
  |o 1  -----| |---         42         |
  |          |/     8 BIT|UNSIGNED   o |
  |o SEL ------'                       |
  |                   Inputs  - 2 +    |
  +====================================+
   the trapezoid, data on the long side, SEL entering the slanted bottom edge
```

`hasDynamicInputs` covers `mux` for its data ports; `receiverPorts` appends `select`; `setInputCount`'s
pruning keeps `select` because it compares port definitions (`calculator-sheet.ts:136-139`).

### Their drawings

In `gate-drawing.tsx` with the gates, under the same rules: `HA` and `FA` a 45 x 60 box with a Σ drawn as a
path (no text), pins for each input; `MUX` the standard trapezoid with SEL's pin entering the slanted
bottom edge (`79-gallery.png` row 5). Input dots anchor to the pins; `output` to the value; `carry-out` to
the carry row.

### What this leaves open for user-made groups (spec 3)

Not designed here; only what this spec must not close:

- **The `type` space.** Composites are operation ids, so a user group can be a new stored type of its own
  (with a nested graph) without colliding with anything here.
- **The block drawing.** `HA` and `FA` draw a box with pins from a pin list; a user group's node can draw
  itself with the same component and its own pin names.
- **Several named outputs**, each a value row with its dot anchored to it: the pattern `HA` and `FA` set.
- **Inversion stays an id or a group, never a field on a known id.** A group could invert a pin inside
  itself without storing a flag on an existing gate.
- **No composite expands into gates** in 4.1. "Explode into gates" or "collapse into a group" is spec 3's.

---

## 6. With Switches and LEDs

The sheet every check uses, and the first thing a user draws:

```
  [Switch On ]--o A ---|‾‾‾\         1               [LED, lit]
                                     1 BIT|UNSIGNED  o--------o
  [Switch On ]--o B ---|___/---      ●
```

- A Switch sends 1 bit (`{ value: 0n | 1n, bits: 1 }`, `node-types/switch/model.ts:10-12`), so a gate fed
  by Switches is 1 bit wide, and its body reads `0` or `1` over `1 BIT | UNSIGNED` and one bit dot.
- An LED lights when its input is non-zero (`isLedLit`, `node-types/monitor-led/model.ts:31-35`), so a
  gate's 1-bit output lights it exactly when the gate's truth table says 1.
- A gate with a 1-bit and an 8-bit input is 8 bits wide (zero widening); the LED then lights for any
  set bit, which is MONITOR.md's rule and unchanged.
- `HA` with two Switches and two LEDs (S and C) shows the half adder's four rows by clicking; `FA` adds a
  third Switch. A `MUX` with a Switch on SEL flips between two values.
- Built and shown in the running app: two Switches On, the AND reads `1`, the LED is lit
  (`79-node-sheet-100.png`), and the export shows the same (`79-export-crop.png`).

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

and edges naming the new port ids, which are strings like any other:

```jsonc
{ "from": { "node": "h", "port": "carry-out" }, "to": { "node": "f", "port": "carry-in" } },
{ "from": { "node": "sw", "port": "output" }, "to": { "node": "m", "port": "select" } }
```

- `NODE_SUBTYPES.operation.known` (`src-shared/typescript/format/document/v2.ts:182-226`) gains
  `bitwise-nand`, `bitwise-nor`, `bitwise-xnor`, `half-adder`, `full-adder`, `mux`; `BitOperations`
  (`src-shared/typescript/tools/words/domain/blocks.ts:59`) the same six. `BitnumOperations`, the Bits
  sheet's own list, is untouched.
- `inputCount` is read as today (`optional(number())`); the app writes it on the three new gates and on
  `mux`. The model clamps it to 2..6 when it builds ports (see [Follow-ups](#not-in-41)).
- No new field, no schema change other than the list, no new type. The drawings and menu icons store
  nothing. A symbol-style setting, if ever added, is an app setting, never a document field.

### Ready to paste into `DOCUMENT_V2.md`

In the node table, the `operation` row's notes, replacing "AND/OR/XOR carry `inputCount` (2–6).":

> AND, OR, XOR, NAND, NOR, XNOR and `mux` carry `inputCount` (2–6): an input gate's number of inputs, a
> multiplexer's number of data inputs.

In the D7 table, the `operation` row's known subtypes, appended after `as-unsigned`:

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
| a new `operation` id | `hasUnknownKind` finds the id missing from its `NODE_SUBTYPES.operation.known` (`v2.ts:338-356` at `v2.0.0`), so the node is read by `OpaqueNodeV2Schema` (`:363`, the second arm of the nodes union at `:397`): kept whole, fields in their order, written back unchanged | a frame named `operation.bitwise-nand` (`kindName`, `node-types/models.ts:57-68` at `v2.0.0`; `nodes/unknown/unknown-node.tsx`), "Unknown node type", movable and deletable |
| its `inputCount` | part of the opaque node | kept, unread |
| its ports | the frame has none (`NO_PORTS`) | edges into and out of it are kept but not drawn (DOCUMENT_V2.md, D7) |
| a node fed by it | its receiver reads `null` (an unknown kind computes nothing) | `?`, no red dot: nothing silently wrong |
| an edge to `carry-out`, `carry-in`, `select` | port ids are never checked (DOCUMENT_V2.md, "Edges") | kept, invisible, valueless; works again in 4.1 |
| an AND, OR, XOR or NOT in a 4.1 file | known, as before | the 2.0 body (no drawing); the same value, since nothing about the gates' formulas changed |
| a save in 2.0 | opaque nodes and all edges written back (OPERATION.md, "What 2.0 does with a port that is not there") | the file returns to 4.1 intact |

The same holds for any 4.1 build made before this spec: its `known` list lacks the six ids and its reader
is the same code.

### What the 4.1 build does

- Reads the six ids as known operations of the one `operation` kind (`kindOf` gives `operation`).
- Computes them through `operationFunctions` (`node-types/operation/operations.ts:846`).
- `inputCount` outside 2..6 on any input-count operation: clamped to 2..6 by the model, so `mux`'s index
  range is always the number of dots drawn. (Today `ports()` draws `inputCount` dots while `compute`
  reads at most six, `model.ts:100-107` and `383-398`; only a hand-edited file can hold such a count.)
- An edge into a port the node does not declare (`input-e` on a 2-input `mux`): kept and valueless, as
  for any port that is not there (OPERATION.md).

### What an older build drops

Nothing that changes a value: this spec stores **no setting on an existing id**. AND, OR, XOR and NOT gain
a drawing and lose the corner spinner, which are display only; the per-input invert that would have been a
stored field is out.

### Fixtures

One hand-written **input** fixture, `v2-gates-composites`, listed in `__fixtures__/README.md`: two Switches
into each new gate (NAND at `inputCount: 3`, NOR, XNOR), a half adder whose `carry-out` feeds a full
adder's `carry-in`, a `mux` with a Switch on `select`, and LEDs on the outputs. Its tests assert inline: the
reader keeps every id, `inputCount` and edge; the writer round-trips them; `hasUnknownKind` is false for
each. No snapshot of what the code writes, per the fixtures rule.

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
| `operationInputCount` | `Inputs`: the input count row |
| `operationInputCountDecrease` / `operationInputCountIncrease` | `Fewer inputs` / `More inputs`: the stepper buttons' accessible names |

Reused: `operationPort.value`, `result`, `firstValue`, `secondValue`. Port labels stay raw strings: `A` ..
`F`, `CIN`, `0` .. `5`, `SEL`. The menu icons add no key: an entry's accessible text is its name, which is
already `operationNames.<id>`. The copy text's `Carry:` word is built in the model, in English, as the flag
lines are (`FLAG_COPY_WORDS`, `model.ts:557-561`).

---

## 9. Implementation

### Files

The steps of [NODE_KINDS.md](../NODE_KINDS.md#adding-a-kind) for a subtype with no field of its own:

| Step | Files |
| --- | --- |
| 1. stored form | `src-shared/typescript/format/document/v2.ts` (`known`), `src-shared/typescript/tools/words/domain/blocks.ts` (`BitOperations`), the fixture and its README row, `DOCUMENT_V2.md` (the wording above) |
| 2. model | `node-types/operation/operations.ts` (the six functions), `model.ts` (`hasDynamicInputs`, `receiverPorts`, ports, tooltips, `detail` for the carry row, `invalidPorts` for `mux`, the `inputCount` clamp, copy text), `definition.ts` (the Logic menu entries and icons) |
| 2b. body | `nodes/operator/gate-drawing.tsx` (new), `operator-node.tsx` (the row, the anchors, the input count row, the carry row), `operator-node.module.scss`; `ui/dynamic-connection-spinner.*` removed (its only user goes); `nodes/base/base-node.tsx` and the engine's `AnchorRefs` (`Element`) |
| 2c. export | no code ([Implementation form](#implementation-form-and-the-export)) |
| menus | `src-app/ui/menu/types.ts`, `menu-item.tsx`, `menu.module.scss` (the symbol column); `node-types/types.ts`, `palette.ts` (`icon`); `sheets/calculator-sheet/palette-menu.tsx`; `nodes/operator/bits-icons.tsx` (new) |
| 3. lists | none: one kind |
| 4. text | `i18n/languages/en/tools/words.ts` ([i18n](#8-i18n)) |
| 5. spec | this file, and the links in OPERATION.md |
| 6. tests | below |

### Pure functions and their tests

Each formula against an **independent reference**: a per-bit loop over the operands' bits written out as
booleans, not the BigInt operator the code uses.

| Function | Reference and properties |
| --- | --- |
| `nand`, `nor`, `xnor` | per bit, `!(all set)`, `!(any set)`, `count of set is even`; 2 to 6 operands; widths 1, 8, 16, 64 and 1024, mixed widths (zero widening in the high bits, the `0xFFF0` example); fewer than two operands `null`; result unsigned. Also `nand = not(and)` etc. against the existing functions |
| `halfAdder` | per-bit truth table; `A + B = S + 2C` as exact integers at every width above, random and edge patterns (all zeros, all ones, alternating); either operand missing `null` |
| `fullAdder` | per-bit truth table (8 rows); `A + B + CIN = S + 2C`; a 1-bit `CIN` on wider operands touches bit 0 only |
| `mux` | picks input `i` for every `i < n`, `n` from 2 to 6; the output keeps the input's width and sign (a signed 1024-bit input comes out signed 1024-bit); SEL at 1, 8 and 1024 bits, read unsigned (`0xFF` at 8 bits is 255, so invalid on a 6-input mux); `i ≥ n` invalid; selected input missing `null`; unselected inputs missing do not matter |
| ports | per id: receivers, labels, tooltip keys, anchors; `select` after the data ports; `inputCount` clamped |
| `invalidPorts` | `mux` with an out-of-range index marks `select` only |
| copy text | `HA` / `FA` two lines, `MUX` one, `null` with no value |
| codec | the fixture, as [Fixtures](#fixtures) |
| menus | `entriesOf` carries `icon`; an entry with `nameKey` renders a symbol and a name |

### Browser checks

Chrome Beta, scratch profile, the agent's own dev server (task 76's wrapper config, so the user's :5173 is
untouched):

1. **Truth tables:** two Switches into each of the seven gates, each into an LED; all four Switch
   combinations, a screenshot each; a 6-input NAND toggled through its inputs. `HA` and `FA` with LEDs on S
   and C through all rows; `MUX` with a Switch on SEL.
2. **Widths:** an 8-bit AND of two Numbers; a 1024-bit AND (node 486 px wide, dots on the pins, the output
   on the value); a 16 to 32-bit change on a live node (the node widens, wires follow).
3. **Pins:** 2 to 6 inputs on AND, OR and XOR: each dot's centre within 0.5 px of its pin's `y`, measured
   from the DOM, as RENDERING_AND_PERFORMANCE.md's line check does.
4. **Zoom:** 100%, 25%, 10%; strokes scale; nothing detaches.
5. **Export:** SVG and PNG of the check sheet, compared with the screen per node, as task 26's method (the
   drawings in the SVG with resolved colours, no `var(`, no `class=` inside them); Inkscape when available.
6. **Menus:** Logic and Bits open, icons at 100%, names aligned, a click adds the node, dragging the
   button opens the menu at the drop point.
7. **A 2.0 build reading a 4.1 file:** `v2.0.0` from `git archive` built in the scratchpad (task 76's
   method), opening the fixture: six frames named `operation.<id>`, the LEDs fed by them at `?`, nothing
   refused, and after a 2.0 save every node and edge back unchanged.
8. **`minSize`** re-measured for the gates (`360 x 183` measured with the prototype), as NODE_KINDS.md asks
   when a kind's default look changes.

### Help and docs

- `docs/en/app/tools/words/about.md:9`: the gates and the three composites in the calculator line.
- `src-vscode/README.md:14-15`: the same.
- OPERATION.md: "Logic" and "The palette" link here; the Logic menu sketch points to this spec.
- DOCUMENT_V2.md: the wording in [Format](#7-format).
- EXPORT.md: the "inline `<svg>` (icons)" row adds "and the gate drawings".
- NODE_KINDS.md: its palette table still says `operation` is "one button per entry" (stale since task 72);
  the menus row is updated with the symbol column.

### Tasks

| # | Task | Size | Contents |
| --- | --- | --- | --- |
| 1 | **NAND, NOR, XNOR** | S | the ids, functions and tests, ports, i18n, the Logic menu entries (text for now), the fixture's gate part, DOCUMENT_V2.md; browser checks 1 (gates) and 7 |
| 2 | **Gate drawings** | L | `gate-drawing.tsx` for the seven gates, the side-by-side body, anchored pins and output, the input count row and the spinner's removal, the `AnchorRefs` type; browser checks 2 to 5 and 8 |
| 3 | **Menu icons** | M | the menu's symbol column, `icon` on palette entries, the gate and composite icons from task 2's component, the five Bits icons; browser check 6 |
| 4 | **Composites** | M | `half-adder`, `full-adder`, `mux`: functions with the identity tests, ports, the carry row and its anchor, the block and trapezoid drawings, copy text, the fixture's composite part; browser checks 1 (composites), 5 and 7 again; the help and docs lines |

Order 1, 2, 3, 4: each needs the one before (the icons are the drawings; the composites use both). Task 1
is useful alone, and a phase that tightens can stop after any task.

---

## Not in 4.1

| | Why |
| --- | --- |
| BUF | `UNSIGNED` computes it; see [BUF](#buf-recommended-out) (open question 1) |
| Per-input invert (bubbles on inputs) | a stored invert on a known id changes an older build's result silently (OPERATION.md) |
| IEC symbols, or a style setting | one style first; the component takes a style prop (open question 2) |
| Decoder, demultiplexer, comparator, encoder, latches, flip-flops | see [In or out of 4.1](#in-or-out-of-41) |
| Lit pins (a pin drawn in the LED colour when it carries 1) | display only and cheap later; not asked for |
| Icons in the Math, Compare and Width menus, and on the toolbar buttons | open questions 5 and 6 |
| User-made groups | spec 3; see [What this leaves open](#what-this-leaves-open-for-user-made-groups-spec-3) |
| Clamping `inputCount` in the reader (today `optional(number())`) | the model clamps; a schema change would refuse files with a count 2.0 accepts |
