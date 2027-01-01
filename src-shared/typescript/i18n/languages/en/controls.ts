// The texts of the crafted controls every tool shares (src-app/ui/controls/)
export default {
  // AmountStepper: − and + around an amount
  amountStepper: {
    clamped: 'Clamped from {{amount}}',
    decrease: 'Decrease the amount',
    increase: 'Increase the amount',
  },
  // BitRangeSelector: ranges of bits as offset and length
  bitRange: {
    start: 'Start',
    length: 'Length',
    addRange: 'Add range',
    removeRange: 'Remove range',
    noInput: 'No input connected',
  },
  // ChannelSwitches: a picture's channels as four switches
  channels: {
    r: 'Red',
    g: 'Green',
    b: 'Blue',
    a: 'Alpha',
    hint: 'Click: on or off. Double-click or Enter: only this one',
  },
  bitsCanvasLabel: 'Bits ({{bits}} bits)',
  bitsMapperLabel: 'Bit mapper ({{bits}} bits)',
  compactBitsLabel: 'Compact bit field ({{bits}} bits)',
  // A word read as a float, shown exactly (the compact number view, Words' bits sheet)
  float: {
    exact: 'Exact: {{value}}',
    exactCut: 'Exact: {{value}} ({{digits}} digits)',
  },
  signed: 'Signed',
  unsigned: 'Unsigned',
  // The last word of a list of choices: "16, 24 or 32"
  or: 'or',
  // BytesField: a value of bytes as grouped hex or text, with its form and length chips
  bytesField: {
    hex: 'Hex',
    text: 'Text',
    formHint: 'Show and type it as hex digits or as text',
    empty: 'empty',
    length: '{{length}} B',
    lengths: '{{lengths}} bytes',
    notHex: 'Whole bytes of hex digits: 0–9 and a–f, two per byte',
  },
  // A text parameter of BitsMixer's op nodes
  textField: {
    empty: 'empty',
    lines: 'Lines',
    linesHint: 'Edit it in several lines (Ctrl+Enter keeps it)',
    length_one: '{{count}} ch',
    length_other: '{{count}} ch',
    // The length against the length it needs (a custom alphabet's)
    lengthOf_one: '{{count}} / {{need}}',
    lengthOf_other: '{{count}} / {{need}}',
    // A one-line field's quiet text when empty: what it takes
    characters_one: '{{count}} character',
    characters_other: '{{count}} characters',
    oneLine: 'One line only: no line breaks',
  },
  // A number parameter of BitsMixer's op nodes (the compact number input), and the number field
  // (NumberField: a whole number between bounds, with spin buttons)
  numberField: {
    range: 'From {{min}} to {{max}}',
    outOfRange: '{{value}} is outside {{min}} to {{max}}: the node keeps {{kept}}',
    tooSmall: '{{value}} is too small, {{min}} or more: the node keeps {{kept}}',
    tooLarge: '{{value}} is too large, {{max}} or less: the node keeps {{kept}}',
    wholeRange: 'A whole number from {{min}} to {{max}}',
    /** A field that reads sizes: the pill's word while the typed text isn't one */
    sizeNotWholeShort: 'not whole bytes',
    sizeNotSizeShort: 'not a size',
    /** Its hover: why, then the range */
    sizeNotWhole: '{{text}} isn’t a whole number of bytes',
    sizeNotSize:
      '{{text}} isn’t a size: type a whole number, 0x…, or a number with KiB, MiB, GiB, TiB, kB, MB, GB, TB or B (1.5 MiB)',
    /**
     * A prefix typed: the pill's word, as short as a size's (the pill is the field's
     * width), then the hover's words
     */
    prefixDigitsShort16: 'not hex',
    prefixDigitsShort2: 'not binary',
    prefixDigitsShort8: 'not octal',
    prefixEmptyShort: 'no digits',
    prefixUnitShort: 'no units',
    prefixDigits: '{{text}} isn’t a base-{{base}} number: {{found}} isn’t one of its digits',
    prefixEmpty: '{{text}} has no digits after its prefix',
    prefixUnit: '{{text}}: a size takes no prefix (type 16 MiB, or 0x1000000)',
    increase: 'Increase',
    decrease: 'Decrease',
  },
};
