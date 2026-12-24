export default {
  name: 'Words',
  // Its last sheet was closed
  noSheets: 'No sheets. Add one:',
  numberSheet: 'Number Sheet',
  calculatorSheet: 'Calculator Sheet',
  closeSheet: 'Close {{name}}? Its contents go with it.',
  closeSheetQuestion: 'Close {{name}}?',
  closeSheetLinks_one: 'This will break {{count}} Number Link.',
  closeSheetLinks_other: 'This will break {{count}} Number Links.',
  numberReferences: 'Number References',
  // What only Words' monitor sidebar says; the rest is ui.monitorSidebar
  sidebar: {
    // The sidebar's own window
    window: {
      title: '{{name}} · Words sidebar',
      // No document is open
      titleAlone: 'Words sidebar',
      // It stays open beside BitsMixer, whose monitors it doesn't show
      empty: 'Select a monitor in Words to show it here.',
      noSheet: 'No calculator sheet is shown. Show one in Words to see its monitors here.',
    },
  },
  // What a step of the undo did; a sheet's or a node's name follows ("Undo Move ADD")
  history: {
    edit: 'Edit',
    addSheet: 'Add',
    closeSheet: 'Close',
    renameSheet: 'Rename',
    renameNode: 'Rename',
    reorderSheets: 'Reorder sheets',
    setResolution: 'Change resolution of',
    setSigns: 'Change sign in',
    setRows: 'Change rows of',
    setFormats: 'Change formats of',
    addNode: 'Add',
    removeNode: 'Delete',
    moveNode: 'Move',
    addFrame: 'Add frame',
    renameFrame: 'Rename frame',
    colourFrame: 'Change colour of frame',
    resizeFrame: 'Resize frame',
    moveFrame: 'Move frame',
    removeFrame: 'Remove frame',
    connect: 'Connect',
    disconnect: 'Disconnect',
    turnReroute: 'Turn',
    setInputs: 'Change inputs of',
    setFlags: 'Change flags of',
    setColor: 'Change color of',
    toggleSwitch: 'Toggle',
    linkNumber: 'Link',
    unlinkNumber: 'Unlink',
  },
  // The formats a number is shown in (stored as `converters`)
  converters: {
    one: 'Format',
    many: 'Formats',
    asciiAlphabet: 'ASCII Alphabet',
    arithmetic: 'Arithmetic',
  },
  // A word read as a float (the bits sheet's FLOAT, BF16 and E5M2 formats)
  float: {
    rounded: 'Stored as the nearest {{format}}: {{value}}',
    sign: '{{format}} sign: {{bit}} ({{sign}})',
    positive: 'positive',
    negative: 'negative',
    exponent: '{{format}} exponent: {{bits}} = {{biased}} − {{bias}} = {{exponent}}',
    exponentZero: '{{format}} exponent: {{bits}} (zero)',
    exponentSubnormal: '{{format}} exponent: {{bits}} (subnormal: {{exponent}})',
    exponentSpecial: '{{format}} exponent: {{bits}} (all ones: infinity or NaN)',
    mantissa: '{{format}} mantissa: {{bits}}\nSignificand: {{significand}}₂ = {{value}}',
    mantissaInfinity: '{{format}} mantissa: {{bits}} (infinity)',
    mantissaNaN: '{{format}} mantissa: {{bits}} ({{kind}}, payload 0x{{payload}})',
    quietNaN: 'quiet NaN',
    signalingNaN: 'signaling NaN',
    nan: 'NaN',
    stepUp: 'Next {{format}} up: +{{step}}',
    stepDown: 'Next {{format}} down: −{{step}}',
    stepToInfinity: 'Next {{format}} {{direction}}: {{value}}',
    up: 'up',
    down: 'down',
    noStepNaN: 'A NaN has no next {{format}}',
    noStep: 'No next {{format}} {{direction}}',
  },
  // Which rows (word sizes) a number sheet shows (stored as `numberDefinitions`)
  numberRows: 'Rows',
  // The bits sheet's operations and formats (features/bitnum/bits-sheet-items.ts): a button's name,
  // and what each does, for its page in the documentation
  bitsSheet: {
    operations: {
      none: { name: 'Clear all bits' },
      all: { name: 'Set all bits' },
      random: { name: 'Random bits' },
      'bitwise-not': { name: 'Not' },
      'shift-left': { name: 'Shift left' },
      'shift-right': { name: 'Shift right' },
      'shift-right-unsigned': { name: 'Shift right, zeros' },
      'float-down': { name: 'One float down' },
      'float-up': { name: 'One float up' },
    },
  },
  nodes: {
    untitled: 'Node',
    unknownKind: 'Unknown node type',
    mapperPort: 'Mapper',
    // Names that don't fit a sidebar row beside its ports, shortened there
    rowNames: {
      colorRgbaSelector: 'RGBA Selector',
      integerWordsSelector: 'Words Selector',
      colorRgbaComposer: 'RGBA Composer',
      integerWordsComposer: 'Words Composer',
      endiannessConverter: 'Endian Converter',
    },
    // What a port carries, in its hover ("One bit: yes or no, out."); the comma sets its side apart
    portCarries: {
      number: 'a number',
      bit: 'one bit: yes or no,',
      mapper: 'a mapper link',
      // A Reroute with nothing wired to say which
      any: 'a number or a mapper link',
    },
    // The same in the canvas's legend
    portLegend: {
      number: 'a number, of any width',
      bit: 'one bit: yes or no',
      mapper: 'a mapper link: a number to its mapper',
    },
    integerWords: {
      noInput: 'No input connected',
      hi: 'Hi (bits {{range}})',
      lo: 'Lo (bits {{range}})',
      word: 'Word {{index}} (bits {{range}})',
      byte: 'Byte {{index}} (bits {{range}})',
    },
    bitRange: {
      rangeDescription: 'Bits {{range}} ({{length}} bits)',
      bitDescription: 'Bit {{bit}}',
    },
    integerWordsComposer: {
      wordCount: 'Word count',
      wordBits: 'Word size',
      words: 'words',
      bits: '{{bits}} bits',
      output: '= {{bits}} bits',
    },
    endianness: {
      input: 'In',
      output: 'Out',
      bits: '{{bits}} bits',
    },
    number: 'Number',
    operation: 'Operation',
    output: 'Output',
    numberLink: 'Number Link',
    linkNumber: 'Link Number',
    linkNumberNone: 'No number sheet to link',
    unlinkNumber: 'Unlink Number',
    // A Number Link's icon, for a screen reader
    linked: 'Linked number sheet',
    numberLinkMissing: 'Linked sheet not found',
    numberLinkMissingAction: 'Relink or unlink',
    mapperBits: 'Bits Mapper',
    mapperColor32: 'Color32 Mapper',
    selectorIntegerWords: 'Integer Words Selector',
    selectorColorRGBA: 'Color RGBA Selector',
    selectorBitRange: 'Bit Range Selector',
    composerIntegerWords: 'Integer Words Composer',
    composerColorRGBA: 'Color RGBA Composer',
    converterEndianness: 'Endianness Converter',
    monitorNumber: 'Number Monitor',
    monitorColor: 'Color Monitor',
    monitorBits: 'Bits Monitor',
    monitorLed: 'LED Monitor',
    // The LED's color picker: its accessible name and the colors' names
    ledColor: 'Color',
    ledColors: {
      green: 'Green',
      red: 'Red',
      amber: 'Amber',
      blue: 'Blue',
    },
    ledLit: 'Lit',
    ledUnlit: 'Unlit',
    switch: 'Switch',
    reroute: 'Reroute',
    rerouteDelete: 'Delete reroute',
    switchOn: 'On',
    switchOff: 'Off',
    switchToggle: 'Switch state',
    // A value's width, on a monitor's bar in the sidebar
    monitorBits_one: '{{count}} bit',
    monitorBits_other: '{{count}} bits',
    monitorEmpty: {
      noValue: 'No input value',
      noColorData: 'No color data',
    },
    operations: {
      'bitwise-and': 'AND',
      'bitwise-or': 'OR',
      'bitwise-xor': 'XOR',
      'bitwise-not': 'NOT',
      'shift-left': '<<',
      'shift-right': '>>',
      'shift-right-unsigned': '>>>',
      // arithmetic: mnemonics, so the header reads like the palette entries (F6)
      add: 'ADD',
      sub: 'SUB',
      mul: 'MUL',
      div: 'DIV',
      mod: 'MOD',
      negate: 'NEG',
      absolute: 'ABS',
      min: 'MIN',
      max: 'MAX',
      // bits: mnemonics, not symbols; the names below still spell them out
      'rotate-left': 'ROL',
      'rotate-right': 'ROR',
      popcount: 'POPCNT',
      'leading-zeros': 'CLZ',
      'trailing-zeros': 'CTZ',
      'highest-bit': 'MSB',
      parity: 'PARITY',
      'bit-test': 'BIT',
      // compare: mnemonics like the rest
      equals: 'EQ',
      'not-equals': 'NE',
      'less-than': 'LT',
      'less-or-equal': 'LE',
      // width and sign
      'sign-extend': 'SEXT',
      'zero-extend': 'ZEXT',
      truncate: 'TRUNC',
      resize: 'RESIZE',
      'as-signed': 'SIGNED',
      'as-unsigned': 'UNSIGNED',
      // gates (GATES.md, "The new gates")
      'bitwise-nand': 'NAND',
      'bitwise-nor': 'NOR',
      'bitwise-xnor': 'XNOR',
      // composites (GATES.md, "Built-in composites")
      'half-adder': 'HA',
      'full-adder': 'FA',
      mux: 'MUX',
      // float (FLOAT_OPERATION.md)
      'float-add': 'FADD',
      'float-sub': 'FSUB',
      'float-mul': 'FMUL',
      'float-div': 'FDIV',
      'float-sqrt': 'FSQRT',
      'float-fma': 'FMA',
      'float-negate': 'FNEG',
      'float-absolute': 'FABS',
      'float-min': 'FMIN',
      'float-max': 'FMAX',
      'float-equals': 'FEQ',
      'float-less-than': 'FLT',
      'float-less-or-equal': 'FLE',
      'float-unordered': 'FUNORD',
      'int-to-float': 'ITOF',
      'float-to-int': 'FTOI',
      'float-convert': 'FCVT',
    },
    // The names behind the symbols: palette entries only, never a node header or an export
    operationNames: {
      'bitwise-and': 'And',
      'bitwise-or': 'Or',
      'bitwise-xor': 'Xor',
      'bitwise-not': 'Not',
      'shift-left': 'Shift left',
      'shift-right': 'Shift right',
      'shift-right-unsigned': 'Shift right, zeros',
      // arithmetic
      add: 'Add',
      sub: 'Subtract',
      mul: 'Multiply',
      div: 'Divide',
      mod: 'Remainder',
      negate: 'Negate',
      absolute: 'Absolute',
      min: 'Minimum',
      max: 'Maximum',
      // bits
      'rotate-left': 'Rotate left',
      'rotate-right': 'Rotate right',
      popcount: 'Pop count',
      'leading-zeros': 'Leading zeros',
      'trailing-zeros': 'Trailing zeros',
      'highest-bit': 'Highest bit',
      parity: 'Parity',
      'bit-test': 'Bit test',
      // compare
      equals: 'Equals',
      'not-equals': 'Not equals',
      'less-than': 'Less than',
      'less-or-equal': 'At most',
      // width and sign
      'sign-extend': 'Sign extend',
      'zero-extend': 'Zero extend',
      truncate: 'Truncate',
      resize: 'Resize',
      'as-signed': 'Read signed',
      'as-unsigned': 'Read unsigned',
      // gates
      'bitwise-nand': 'Nand',
      'bitwise-nor': 'Nor',
      'bitwise-xnor': 'Xnor',
      // composites
      'half-adder': 'Half adder',
      'full-adder': 'Full adder',
      mux: 'Multiplexer',
      // float
      'float-add': 'Add',
      'float-sub': 'Subtract',
      'float-mul': 'Multiply',
      'float-div': 'Divide',
      'float-sqrt': 'Square root',
      'float-fma': 'Fused multiply-add',
      'float-negate': 'Negate',
      'float-absolute': 'Absolute',
      'float-min': 'Minimum',
      'float-max': 'Maximum',
      'float-equals': 'Equals',
      'float-less-than': 'Less than',
      'float-less-or-equal': 'At most',
      'float-unordered': 'Unordered',
      'int-to-float': 'From integer',
      'float-to-int': 'To integer',
      'float-convert': 'Convert format',
    },
    // What each node does: the sidebar's hover and its page in the documentation. First what it
    // does, then what one would get wrong. Plain words, without markup
    descriptions: {
      number:
        'A value you type, in decimal or in any of its formats. An integer gets the smallest width of 8, 16 and so on to 1024 bits that holds it; typing in the float row keeps the width. Its sign chip says how the bits are read.',
      numberLink:
        'The value of a number sheet of this document, with its width and sign. A change on either side shows on both. If the sheet is gone, it gives no value.',
      switch:
        'One bit you turn on and off: 1 or 0. It goes wherever a number does, but it is one bit wide, so NOT of a 1 is 0.',
      reroute:
        'A dot in a wire, to bend it or to split it to several nodes. What passes doesn’t change: the value, its width, its sign and its float format.',
      mapperBits:
        'The bits of a Number as a grid. Press a bit to turn it over in the Number itself: a mapper changes its source and has no output.',
      mapperColor32:
        'A Number as a color, with sliders that change the Number itself. Wire one 32-bit Number to C32, or 8-bit Numbers to R, G, B and A, not both. Red is the lowest byte of the 32 bits and alpha the highest.',
      selectorIntegerWords:
        'Cuts a number into equal words and gives each one you pick as a number of its own. Word 1 is the lowest. The results are unsigned, and a 4-bit word comes out 8 bits wide.',
      selectorColorRGBA:
        'Splits a 32-bit color into red, green, blue and alpha, 8 bits each. Red is the lowest byte. A value of any other width gives nothing.',
      selectorBitRange:
        'Takes ranges of bits out of a number, each as a number of its own. A range has a first bit, counted from 0 at the low end, and a length. Its result is unsigned, at least 8 bits wide, and nothing when the range ends past the input.',
      composerIntegerWords:
        'Joins 2, 4 or 8 numbers into one of up to 1024 bits. The first input is the lowest word. An input without a wire counts as 0, and a value wider than the word size gives nothing.',
      composerColorRGBA:
        'Joins red, green, blue and alpha, 8 bits each, into one 32-bit color with red in the lowest byte. An input without a wire counts as 0, so without alpha the color is transparent.',
      converterEndianness:
        'Puts the bytes of a number in the opposite order. It uses the input’s whole width: 0x1234 gives 0x3412 at 16 bits and 0x34120000 at 32. The result is unsigned.',
      monitorNumber:
        'Shows a number in decimal and in the formats you choose. Its own sign chip says how it reads the bits, whatever the sign of the value: a new one reads them signed, so an 8-bit 255 shows as -1.',
      monitorColor:
        'Shows the lowest 32 bits of a number as a color, with its red, green, blue and alpha. Red is the lowest byte. A value of fewer than 32 bits shows no color.',
      monitorBits:
        'Shows every bit of a number as a grid, at the number’s own width. It only shows them: the Bits Mapper is the one that changes bits.',
      monitorLed:
        'A light that is on when its input isn’t zero, whatever its width. It looks at the bits, so a float −0.0 lights it too.',
    },
    operationDescriptions: {
      'bitwise-and':
        'Each bit of the result is 1 where all the wired inputs, at least two, have a 1. The result is unsigned and as wide as the widest input; a narrower one counts as zeros above its width.',
      'bitwise-or':
        'Each bit of the result is 1 where any of the wired inputs has a 1. The result is unsigned and as wide as the widest input; a narrower one counts as zeros above its width, even a negative one.',
      'bitwise-xor':
        'Each bit of the result is 1 where an odd number of the wired inputs have a 1: with two, where they differ. The result is unsigned and as wide as the widest input.',
      'bitwise-not':
        'Turns every bit over, at the input’s own width: NOT of 0x0F is 0xF0 at 8 bits and 0xFFF0 at 16. The result is unsigned.',
      'bitwise-nand':
        'AND with every bit turned over: 0 only where all the wired inputs have a 1. A narrower input counts as zeros above its width, so the result has ones there.',
      'bitwise-nor':
        'OR with every bit turned over: 1 only where none of the wired inputs has a 1. The result is unsigned and as wide as the widest input.',
      'bitwise-xnor':
        'XOR with every bit turned over: 1 where an even number of the wired inputs have a 1. With two inputs, that is where they are the same.',
      'half-adder':
        'Adds two bits, at each place of A and B on its own: the sum goes to one output and the carry to the other. No carry moves to the next place, so A + B is the sum plus twice the carry.',
      'full-adder':
        'Adds three bits, at each place of A, B and CIN on its own: the sum goes to one output and the carry to the other. No carry moves to the next place, so A + B + CIN is the sum plus twice the carry. All three inputs need a wire.',
      mux: 'Sends on one of its inputs: the one whose number, counted from 0, arrives at SEL. The value keeps its width and sign, but not a float format you chose for it. A SEL past the last input gives nothing.',
      add: 'Adds two numbers. The result grows to the width it needs, so 200 + 100 is 300, at 16 bits. With Wrap at input width it stays as wide as the inputs and loses what doesn’t fit: 44.',
      sub: 'Takes MINUS away from VALUE. A result below zero is signed, and it grows to the width it needs. With Wrap at input width it wraps around instead: 1 - 2 is 255 for unsigned 8-bit inputs.',
      mul: 'Multiplies two numbers. The result grows to the width it needs, up to 1024 bits. With Wrap at input width it stays as wide as the inputs and keeps only the low bits of the product.',
      div: 'Divides DIVIDEND by DIVISOR and drops the fraction, toward zero: -7 / 2 is -3. The node shows the remainder under the result. Dividing by zero gives nothing.',
      mod: 'What is left of DIVIDEND after a division by DIVISOR. It has the sign of the dividend: -7 % 2 is -1, not 1. A divisor of zero gives nothing.',
      negate:
        'Changes the sign of a number. The result grows if it has to: an 8-bit -128 becomes 128, at 16 bits. With Wrap at input width it stays -128, because 8 signed bits end at 127.',
      absolute:
        'The distance of a number from zero: -5 becomes 5. The result grows if it has to: an 8-bit -128 becomes 128, at 16 bits. With Wrap at input width it stays -128.',
      min: 'The smaller of two numbers, each read with its own sign: an 8-bit 0xFF is below 1 when it is signed (-1) and above it when it isn’t (255). The result is as wide as the wider input.',
      max: 'The larger of two numbers, each read with its own sign. The result is signed if either input is, and as wide as the wider one, or wider where the value needs it: an unsigned 255 beside a signed 8-bit number is 255 at 16 bits.',
      'shift-left':
        'Moves the bits to the left and fills with zeros. The result stays as wide as VALUE, so what is pushed past its top is lost. A shift by the whole width or more gives 0.',
      'shift-right':
        'Moves the bits to the right. A signed VALUE is filled with copies of its top bit, so it keeps its sign; an unsigned one is filled with zeros. A negative number rounds down: -7 >> 1 is -4.',
      'shift-right-unsigned':
        'Moves the bits to the right and fills with zeros, whatever the sign of VALUE. The result is unsigned, so a negative number becomes a large one: -8 >>> 1 is 124 at 8 bits.',
      'rotate-left':
        'Moves the bits to the left, and those pushed out at the top come back at the bottom. The width decides where that is: 0x80 by 1 is 0x01 at 8 bits and 0x0100 at 16. The result is unsigned.',
      'rotate-right':
        'Moves the bits to the right, and those pushed out at the bottom come back at the top. The width decides where that is: 1 by 1 is 0x80 at 8 bits and 0x8000 at 16. The result is unsigned.',
      popcount:
        'Counts the bits that are 1. A negative number is counted as it is stored, so -1 has as many as it is wide: 8 at 8 bits, 32 at 32.',
      'leading-zeros':
        'Counts the zeros above the highest 1. The width counts too: 1 has 7 at 8 bits and 31 at 32. For 0 the result is the whole width.',
      'trailing-zeros':
        'Counts the zeros below the lowest 1: 8 has 3. For 0 the result is the whole width.',
      'highest-bit':
        'The place of the highest 1, counted from 0 at the low end: 0 for 1, and 7 for 128. 0 has no such bit, and gives nothing.',
      parity:
        'One bit: 1 when an odd number of the input’s bits are 1, and 0 when an even number are.',
      'bit-test':
        'Reads one bit of VALUE: the one at the place BIT, counted from 0 at the low end. A place past the width of VALUE gives nothing.',
      equals:
        '1 when A and B are the same number, else 0. Their widths don’t matter but their signs do: an 8-bit 0xFF that is signed (-1) isn’t the one that is unsigned (255).',
      'not-equals':
        '1 when A and B are different numbers, else 0. Their widths don’t matter but their signs do: an 8-bit 0xFF that is signed (-1) isn’t the one that is unsigned (255).',
      'less-than':
        '1 when A is below B, else 0. Each is read with its own sign: an 8-bit 0xFF is below 1 when it is signed (-1). For A > B, swap the two wires.',
      'less-or-equal':
        '1 when A is below B or the same number, else 0. Each is read with its own sign: an 8-bit 0xFF is below 1 when it is signed (-1). For A >= B, swap the two wires.',
      'sign-extend':
        'Makes a number wider and fills the new bits with copies of its top bit. It does so for an unsigned number too, and the result is signed: 0x80 at 8 bits becomes -128. To a narrower width it only keeps the low bits.',
      'zero-extend':
        'Makes a number wider and fills the new bits with zeros. The result is unsigned, so an 8-bit -1 becomes 255. To a narrower width it only keeps the low bits.',
      truncate:
        'Keeps the low bits of a number and drops the rest: 0x1234 becomes 0x34 at 8 bits. A signed number stays signed, so what is left can be negative: 200 becomes -56. To a wider width it fills with zeros.',
      resize:
        'Gives a number another width, and keeps its value when it gets wider: a signed number is filled with its top bit, an unsigned one with zeros. To a narrower width it only keeps the low bits, and the value can change.',
      'as-signed':
        'Reads the same bits as a signed number: an 8-bit 255 becomes -1. The bits and the width stay as they are.',
      'as-unsigned':
        'Reads the same bits as an unsigned number: an 8-bit -1 becomes 255. The bits and the width stay as they are.',
      'float-add':
        'Adds two floats and rounds the sum to their format. The inputs are read as the bits of floats: an integer 1 isn’t 1.0 until From integer converts it. Both must be as wide as the format.',
      'float-sub':
        'Takes the float MINUS away from the float VALUE and rounds the difference to their format. Infinity minus infinity is NaN.',
      'float-mul':
        'Multiplies two floats and rounds the product to their format. Zero times infinity is NaN.',
      'float-div':
        'Divides the float DIVIDEND by the float DIVISOR and rounds the quotient to their format. Division by zero has a result here: infinity, or NaN for 0 / 0. E4M3 has no infinity, so there it is always NaN.',
      'float-sqrt':
        'The square root of a float, rounded to its format. Below zero it is NaN, but the root of −0 is −0.',
      'float-fma':
        'A × B + ADDEND, rounded once, at the end. A Multiply and then an Add round twice, and can give another result.',
      'float-negate':
        'Turns over the sign bit of a float and nothing else. Nothing is rounded, 0 becomes −0, and a NaN stays one.',
      'float-absolute':
        'Clears the sign bit of a float and changes nothing else. Nothing is rounded, −0 becomes 0, and a NaN stays one.',
      'float-min':
        'The smaller of two floats. If either is NaN, so is the result, and −0 is below 0 (IEEE 754 minimum).',
      'float-max':
        'The larger of two floats. If either is NaN, so is the result, and 0 is above −0 (IEEE 754 maximum).',
      'float-equals':
        '1 when two floats are the same number, else 0. A NaN equals nothing, not even itself, and −0 equals 0.',
      'float-less-than':
        '1 when the float A is below the float B, else 0. With a NaN on either side it is 0, and so is the opposite question.',
      'float-less-or-equal':
        '1 when the float A is below the float B or equal to it, else 0. With a NaN on either side it is 0, even for a NaN and itself.',
      'float-unordered':
        '1 when A or B is NaN, else 0: such a pair has no order. Wire one float to both inputs to ask whether it is NaN.',
      'int-to-float':
        'Turns an integer into a float, rounded to the format. Large ones lose their last digits: binary32 has every integer only up to 16777216. Auto takes the format as wide as the integer, so an 8-bit one becomes an E4M3: choose binary32 for an ordinary float.',
      'float-to-int':
        'Turns a float into an integer and drops the fraction, toward zero: -1.9 becomes -1. A value that doesn’t fit becomes the nearest one that does, and NaN becomes 0.',
      'float-convert':
        'Turns a float into another format. A wider one holds the same number; a narrower one rounds it, so 0.1 goes to fewer bits and doesn’t come back the same.',
    },
    // Other words the sidebar's search finds an entry by, besides its name and its mnemonic,
    // separated by commas
    aliases: {
      add: '+',
      sub: '-',
      mul: '*',
      div: '/',
      mod: '%',
      'bitwise-and': '&',
      'bitwise-or': '|',
      'bitwise-xor': '^',
      'bitwise-not': '~',
      'shift-left': 'shl',
      'shift-right': 'shr, sar',
      'shift-right-unsigned': 'shr',
      equals: '==',
      'not-equals': '!=',
      'less-than': '<',
      'less-or-equal': '<=',
      'float-add': '+',
      'float-sub': '-',
      'float-mul': '*',
      'float-div': '/',
      endianness: 'byte swap',
      reroute: 'junction, dot, bend, split wire, fan out, turn',
    },
    // The sidebar's groups
    groups: {
      numbers: 'Numbers',
      wiring: 'Wiring',
      mappers: 'Mappers',
      selectors: 'Selectors',
      composers: 'Composers',
      converters: 'Converters',
      monitors: 'Monitors',
      logic: 'Logic',
      math: 'Math',
      bits: 'Bits',
      compare: 'Compare',
      width: 'Width',
      float: 'Float',
    },
    // The operations' port tooltips (the translatable half of a port)
    operationPort: {
      value: 'Value',
      valueToShift: 'Value to shift',
      shiftBy: 'Bits to shift by',
      // bits (OPERATION.md, "Tooltips, per operation")
      valueToRotate: 'Value to rotate',
      rotateBy: 'Bits to rotate by',
      count: 'Count',
      highestPlace: 'Place of the highest 1, from 0 at the low end',
      oddOrEven: '1 for an odd number of ones, 0 for an even one',
      bitToRead: 'Bit to read, 0 is the lowest',
      bit01: 'That bit, 0 or 1',
      result: 'Result',
      // arithmetic
      firstValue: 'First value',
      secondValue: 'Second value',
      minuend: 'Value to subtract from',
      subtrahend: 'Value to subtract',
      dividend: 'Dividend',
      divisor: 'Divisor',
      sum: 'Sum',
      difference: 'Difference',
      product: 'Product',
      quotient: 'Quotient, a whole number: the fraction is dropped (see the remainder)',
      remainder: 'Remainder',
      theSmaller: 'The smaller',
      theLarger: 'The larger',
      // compare, width and sign
      leftValue: 'Left value',
      rightValue: 'Right value',
      oneOrZero: '1 or 0',
      valueToResize: 'Value to resize',
      atTargetWidth: 'Result at the target width',
      otherReading: 'The same bits, the other reading',
      // flag ports
      carryOut: 'Carry out',
      borrowOut: 'Borrow out',
      resultDoesNotFit: 'Result does not fit',
      // the shift and rotate carry says which bit it is (spec tooltip table)
      lastBitShiftedOut: 'Last bit shifted out',
      wrappedBit: 'Bit that wrapped around',
      // the composites (GATES.md, section 8 "i18n")
      sumBits: 'Sum of each bit, carries left out',
      carryOutBits: 'Carry of each bit, into the bit above',
      carryInBits: 'Carry into each bit',
      muxInput: 'Sent on when SEL picks this input',
      muxSelect: 'Which input to send on, 0 is the top one',
      selectedValue: 'The selected value',
      // float (FLOAT_OPERATION.md, "Tooltips, per operation")
      floatSum: 'Sum, rounded',
      floatDifference: 'Difference, rounded',
      floatProduct: 'Product, rounded',
      floatQuotient: 'Quotient, rounded',
      squareRoot: 'Square root, rounded',
      firstFactor: 'First factor',
      secondFactor: 'Second factor',
      addend: 'Value added to the product',
      fusedResult: 'A × B + ADDEND, rounded once',
      // the float conversions
      integerToConvert: 'Integer, read by its own sign',
      floatOfInteger: 'The integer as a float, rounded',
      valueToConvert: 'Value to convert',
      truncatedInteger: 'The integer, truncated toward zero and clamped to the width',
      inTargetFormat: 'The value in the target format, rounded',
      // the float flag ports
      floatInvalid:
        'No meaningful result: 0/0, ∞ − ∞, 0 × ∞, the root of a negative number, an integer out of range, or a signaling NaN (any NaN in FLT, FLE and FTOI)',
      floatDivideByZero: 'A nonzero number divided by zero',
      floatOverflow: 'The rounded result is beyond the largest finite value',
      floatUnderflow: 'The result is tiny (below the smallest normal, after rounding) and inexact',
      floatInexact: 'The result was rounded: it differs from the exact one',
    },
    // The body's amount control (OPERATION.md, "Amounts"); its buttons' texts are the stepper's
    // (controls.amountStepper)
    operationAmount: 'Amount',
    // The body's target-width control (OPERATION.md, "Width and sign")
    operationTargetBits: 'To',
    operationTargetBitsOption: '{{bits}} bits',
    operationTargetBitsUnset: 'Unset',
    /** Marks A's own width in the list */
    operationTargetBitsOfA: "A's width",
    // The body's flag rows: the word, the node adds the untranslated mark (CY / BW / OV)
    operationFlag: {
      carry: 'Carry',
      borrow: 'Borrow',
      overflow: 'Overflow',
      // the IEEE flags (FLOAT_OPERATION.md, "Flags"); a float node reads `Overflow (OF)`
      invalid: 'Invalid',
      divideByZero: 'Divide by zero',
      underflow: 'Underflow',
      inexact: 'Inexact',
    },
    // A float operation's format control (FLOAT_OPERATION.md, "Format and width"); the format
    // names (binary32, bfloat16, E4M3) are names, not words, and are not translated
    floatFormat: 'Format',
    floatFormatAuto: 'Auto',
    floatFormatAutoResolved: 'Auto · {{format}}',
    /** `ITOF` on Auto with an integer whose width has no float format */
    floatFormatAutoNone: 'Auto (none for {{bits}} bits)',
    /** The muted width beside each format in the list */
    floatFormatOption: '{{bits}} bits',
    // `FCVT`'s target format picker: the same word as the target width's (FLOAT_OPERATION.md)
    floatTargetFormat: 'To',
    floatTargetFormatUnset: 'Unset',
    // `FTOI`'s option row (FLOAT_OPERATION.md, "Conversions")
    floatUnsigned: 'Unsigned result',
    // A rounding float operation's rounding row (FLOAT_OPERATION.md, "Rounding")
    floatRounding: 'Rounding',
    floatRoundingMode: {
      nearestEven: 'Nearest, ties to even',
      towardZero: 'Toward zero',
      up: 'Up (toward +∞)',
      down: 'Down (toward −∞)',
    },
    // The body's width switch (OPERATION.md, "Width")
    operationWrap: 'Wrap at input width',
    /** The chip under DIV's remainder row: what integer division dropped */
    operationRemainder: 'Remainder',
    /** The chip under the `HA` / `FA` carry row (GATES.md), as `operationRemainder` is DIV's */
    operationCarry: 'Carry',
    // A port's tooltip while the port is invalid
    operationInvalid: {
      divideByZero: 'Division by zero',
      bitOutOfRange: "Bit is past the value's width",
      noSetBit: 'No bit is set',
      noSuchInput: 'No input with this number',
      // a float operand that can't be read in the node's format (FLOAT_OPERATION.md)
      formatWidth: 'A {{bits}}-bit value; {{format}} is {{formatBits}} bits',
      formatTag: 'This value is {{tag}}; the node reads {{format}}',
      noFormat: 'No float format has {{bits}} bits',
    },
    // Why any other port is invalid, first in its hover
    invalid: {
      wrongWidth: 'Takes {{needed}} bits, not {{bits}}',
      tooWide: 'Takes up to {{needed}} bits, not {{bits}}',
      color32Too: 'C32 is wired too, and it has all four channels',
      rangePastInput: 'Ends past the {{bits}}-bit input',
      wordPastInput: 'The {{bits}}-bit input has no such word',
      sheetGone: 'The linked number sheet is gone',
      loop: 'Its wire is part of a loop',
      source: 'Comes from an invalid port',
    },
  },
  // Words' section of the settings screen
  settings: {
    title: 'Words',
    calculator: 'Calculator',
    dragLock: 'Drag moves the sheet',
    dragLockHint: 'Off, a drag on the empty sheet selects nodes, and Space with a drag moves it.',
  },
};
