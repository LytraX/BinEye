/**
 * What the documentation says of Words besides what the app itself shows (@shared/i18n/languages/en/tools/words.ts has the
 * names, the descriptions and the ports' hovers). Only the documentation's build reads it
 * (src-app/features/tools/words/features/docs/), so the app doesn't carry it.
 */
import type { PaletteGroup } from '@/words/features/calculator/node-types/types';
import type {
  BITS_SHEET_FORMATS,
  BITS_SHEET_ROWS,
  BitsSheetOperation,
} from '@/words/features/bitnum/bits-sheet-items';
import type { EntryKey, ExampleId } from '@/words/features/docs/examples';

interface ItemText {
  name: string;
  description: string;
}

interface PortText {
  name: string;
  text: string;
}

export interface WordsDocsTexts {
  calculator: { title: string; line: string };
  /** Each group in one line */
  groups: Record<PaletteGroup, string>;
  /** The names of the ports that have none on their node */
  portNames: { input: string; result: string; sum: string; carry: string };
  /** The ports whose hover says only what they carry, by the entry and the port */
  ports: Partial<Record<EntryKey, Record<string, PortText>>>;
  /** The outputs that the node's own settings make */
  outputs: Partial<Record<EntryKey, PortText & { id: string }>>;
  /** When a flag's output is there */
  flagOn: string;
  settingTypes: Record<'choice' | 'switch' | 'number' | 'list' | 'sheet' | 'angles', string>;
  settings: Record<SettingName, string>;
  settingNames: Record<OwnSettingName, string>;
  settingValues: Record<'on' | 'off' | 'none' | 'signed' | 'unsigned' | 'leftToRight', string>;
  /** What is known of a value besides its digits */
  value: { signed: string; unsigned: string; bit: string };
  captions: { [Key in EntryKey]: Record<ExampleId<Key>, string> };
  bitsSheet: {
    title: string;
    line: string;
    picture: string;
    width: { title: string; text: string };
    operations: { title: string; text: string; head: string[] };
    formats: { title: string; text: string; head: string[] };
    rows: { title: string; text: string; head: string[] };
    /** A button's sign, as plain text has it */
    buttons: Record<BitsSheetOperation, string>;
    basesSpan: string;
    /** How the widths are listed */
    widths: string;
    /** A row of integers as the Rows picker names one */
    integerRow: string;
    operationTexts: Record<BitsSheetOperation, string>;
    formatTexts: Record<(typeof BITS_SHEET_FORMATS)[number]['id'], ItemText>;
    rowTexts: Record<(typeof BITS_SHEET_ROWS)[number], ItemText>;
    /** Other words the page is found by */
    aliases: string[];
  };
}

/** The settings that the node itself doesn't name */
export type OwnSettingName =
  | 'inputs'
  | 'flags'
  | 'sign'
  | 'formats'
  | 'state'
  | 'words'
  | 'rangeStart'
  | 'rangeLength'
  | 'ranges'
  | 'link'
  | 'directions';

export type SettingName =
  | OwnSettingName
  | 'muxInputs'
  | 'shift'
  | 'rotate'
  | 'bit'
  | 'targetBits'
  | 'integerBits'
  | 'targetFormat'
  | 'format'
  | 'resultFormat'
  | 'rounding'
  | 'unsigned'
  | 'wrap'
  | 'wrapFlags'
  | 'linkSign'
  | 'monitorSign'
  | 'wordCount'
  | 'wordBits'
  | 'ledColor';

const texts: WordsDocsTexts = {
  calculator: {
    title: 'Calculator',
    line: 'The nodes of a calculator sheet: the values, the operations that compute with them, and what shows a result.',
  },
  groups: {
    number: 'Where a value comes from: typed in, taken from a number sheet, or one bit to switch.',
    wiring: 'What bends a wire and splits it.',
    mapper: 'Show a Number as bits or as a color, and change it there.',
    selector: 'Take parts out of a number: words, ranges of bits, color channels.',
    composer: 'Put a number together from its parts.',
    converter: 'Change how a number’s bytes are arranged.',
    monitor: 'Show a value: as a number, a color, its bits or a light.',
    'operation-logic': 'Gates that work on every bit, two adders and a multiplexer.',
    'operation-math': 'Arithmetic with whole numbers. The result grows to the width it needs.',
    'operation-bits': 'Shift, rotate, count and test the bits of a number.',
    'operation-compare': 'Compare two whole numbers. The result is one bit.',
    'operation-width': 'Give a number another width, or read it with or without a sign.',
    'operation-float': 'Arithmetic, compares and conversions of floats, from 8 to 256 bits.',
  },
  portNames: { input: 'Input', result: 'Result', sum: 'Sum', carry: 'Carry' },
  ports: {
    number: {
      output: { name: 'Value', text: 'What it holds, with its width and its sign.' },
      'mapper-a': {
        name: 'Mapper',
        text: 'The same value for a mapper, which can change it. Wire it to a Bits Mapper or a Color32 Mapper.',
      },
    },
    'number.link': {
      output: { name: 'Value', text: 'What the number sheet holds, with its width and its sign.' },
      'mapper-a': {
        name: 'Mapper',
        text: 'The same value for a mapper. What the mapper changes, it changes in the number sheet.',
      },
    },
    switch: { output: { name: 'State', text: '1 while it is on, 0 while it is off.' } },
    reroute: {
      in: { name: 'In', text: 'A number or a mapper link: the first wire decides which.' },
      out: { name: 'Out', text: 'What came in, unchanged. It can go to any number of inputs.' },
    },
    'mapper.bits': {
      'input-mapper': {
        name: 'Number',
        text: 'The Mapper output of the Number to show and change.',
      },
    },
    'mapper.color32': {
      'input-color32': { name: 'C32', text: 'The whole color, from a Number of 32 bits.' },
      'input-r': { name: 'R', text: 'Red, from a Number of 8 bits.' },
      'input-g': { name: 'G', text: 'Green, from a Number of 8 bits.' },
      'input-b': { name: 'B', text: 'Blue, from a Number of 8 bits.' },
      'input-a': { name: 'A', text: 'Alpha, from a Number of 8 bits: 0 is transparent.' },
    },
    'selector.integer-words': { input: { name: 'Input', text: 'The number to cut into words.' } },
    'selector.color-rgba': {
      input: { name: 'Input', text: 'The color: a number of 32 bits.' },
      'output-r': { name: 'R', text: 'Red: bits 0–7.' },
      'output-g': { name: 'G', text: 'Green: bits 8–15.' },
      'output-b': { name: 'B', text: 'Blue: bits 16–23.' },
      'output-a': { name: 'A', text: 'Alpha: bits 24–31.' },
    },
    'selector.bit-range': { input: { name: 'Input', text: 'The number to take the bits from.' } },
    'composer.integer-words': {
      output: { name: 'Result', text: 'All the words as one number, the first one lowest.' },
    },
    'composer.color-rgba': {
      'input-r': { name: 'R', text: 'Red, up to 8 bits wide.' },
      'input-g': { name: 'G', text: 'Green, up to 8 bits wide.' },
      'input-b': { name: 'B', text: 'Blue, up to 8 bits wide.' },
      'input-a': { name: 'A', text: 'Alpha, up to 8 bits wide: 0 is transparent.' },
      output: { name: 'Result', text: 'The color, as an unsigned number of 32 bits.' },
    },
    'converter.endianness': {
      input: { name: 'Input', text: 'The number to turn around.' },
      output: { name: 'Result', text: 'The same bytes in the opposite order, at the same width.' },
    },
    'monitor.number': { input: { name: 'Input', text: 'The number to show.' } },
    'monitor.color': {
      input: { name: 'Input', text: 'The number whose lowest 32 bits are the color.' },
    },
    'monitor.bits': { input: { name: 'Input', text: 'The number whose bits to show.' } },
    'monitor.led': { input: { name: 'Input', text: 'The light is on while this isn’t zero.' } },
  },
  outputs: {
    'selector.integer-words': {
      id: 'words',
      name: 'The words',
      text: 'An output for each word you pick, named by its bits: 0–15 is the lowest word of 16 bits.',
    },
    'selector.bit-range': {
      id: 'ranges',
      name: 'The ranges',
      text: 'An output for each range, named by its bits: 0–7 at first.',
    },
  },
  flagOn: '{{flag}} is on',
  settingTypes: {
    choice: 'choice',
    switch: 'on or off',
    number: 'whole number',
    list: 'one or more',
    sheet: 'a number sheet',
    angles: 'two directions',
  },
  settings: {
    inputs: 'The − and + at the node’s top left take an input away or add one, up to six.',
    muxInputs:
      'The − and + at the node’s top left take an input away or add one, up to six besides SEL.',
    shift: 'How many places to shift, up to the width of VALUE. A wire on SHIFT takes its place.',
    rotate:
      'How many places to rotate, less than the width of VALUE. A wire on ROTATE takes its place, and there a larger amount goes around.',
    bit: 'Which bit to read, from 0 at the low end. A wire on BIT takes its place.',
    targetBits: 'The width of the result.',
    integerBits: 'The width of the integer.',
    targetFormat: 'The format of the result.',
    format:
      'The float format the inputs are read in. Auto takes the one the first input was made in, or else the usual one of its width: E4M3 at 8 bits, and binary16 to binary256 from 16 bits on. bfloat16 and E5M2 have to be chosen. An input of another width or format gives no result.',
    resultFormat:
      'The format of the result. Auto takes the usual one that is as wide as the integer.',
    rounding: 'Where a result goes that lies between two floats of the format.',
    unsigned:
      'On, the result is unsigned: it starts at 0 and reaches twice as far. Off, it is signed.',
    wrap: 'On, the result stays as wide as the widest input and loses what doesn’t fit. Off, it grows to the width it needs.',
    flags: 'Each one you turn on adds an output.',
    wrapFlags: 'Each one you turn on adds an output. They are there while the result wraps.',
    sign: 'How the bits are read. The chip under the value changes it.',
    linkSign: 'How the bits are read. It is the number sheet’s own sign, so it changes there too.',
    monitorSign:
      'How the decimal row reads the bits, whatever the sign of the value. The chip under it changes it.',
    formats:
      'More rows under the decimal one, from the node’s menu: any base from 2 to 64, as A2 to A64, and the bits read as a float.',
    state: 'Press it, or the words beside it.',
    words:
      'Press a word to give it an output, and press it again to take the output away. The rows have every size from the input’s own down to 8 bits, or 4 for an 8-bit input.',
    rangeStart: 'The range’s first bit, from 0 at the low end.',
    rangeLength: 'How many bits it has.',
    ranges: 'Add range, under the last one, adds another with an output of its own.',
    link: 'From the node’s menu, under Link Number: the number sheet whose value it shows. Unlinked, it keeps that value as its own.',
    directions:
      'Where the wire comes in and where it goes out. Drag either knob around the dot. {{keys:reroute.turn}} turns both a quarter when it’s selected, and so does its menu.',
    wordCount: 'How many inputs there are.',
    wordBits: 'The width of each word. All of them together can have 1024 bits.',
    ledColor: 'The color of the light.',
  },
  settingNames: {
    inputs: 'Inputs',
    flags: 'Flags',
    sign: 'Sign',
    formats: 'Formats',
    state: 'State',
    words: 'Words',
    rangeStart: 'Start',
    rangeLength: 'Length',
    ranges: 'Ranges',
    link: 'Number sheet',
    directions: 'Directions',
  },
  settingValues: {
    on: 'On',
    off: 'Off',
    none: 'None',
    signed: 'Signed',
    unsigned: 'Unsigned',
    leftToRight: 'in at the left, out at the right',
  },
  value: { signed: '{{bits}} bits, signed', unsigned: '{{bits}} bits, unsigned', bit: '1 bit' },
  captions: {
    number: {
      negative: 'Type -2 and the number is signed, 8 bits wide: the bits are 0xFE.',
    },
    'number.link': {
      sheet: 'The number sheet “Number A” holds 1000 at 64 bits, and the link gives the same.',
    },
    switch: { on: 'Turned on, it gives a 1 that is one bit wide.' },
    reroute: { same: 'A 16-bit -5 passes, and stays a 16-bit -5.' },
    'mapper.bits': { grid: '5 has bits 0 and 2 set. Press another one and the Number changes.' },
    'mapper.color32': {
      orange:
        'An opaque orange: red 255, green 128, blue 0 and alpha 255, with red in the lowest byte.',
    },
    'selector.integer-words': {
      halves: 'The two halves of a 32-bit number, each 16 bits wide.',
    },
    'selector.color-rgba': { orange: 'The four parts of an opaque orange.' },
    'selector.bit-range': {
      rgb565: 'An orange pixel in 16 bits: 5 for red at the top, 6 for green and 5 for blue.',
    },
    'composer.integer-words': {
      bytes: 'Two bytes make one 16-bit number. The first input is the low byte.',
    },
    'composer.color-rgba': { orange: 'An opaque orange from its four parts.' },
    'converter.endianness': {
      swap: 'The two bytes of a 16-bit number change places.',
      wide: 'The same number at 32 bits has two more bytes, and they move too.',
    },
    'monitor.number': {
      signed: 'An unsigned 255 in a new monitor, which reads the bits as a signed number: -1.',
    },
    'monitor.color': { orange: 'An opaque orange, and the four numbers that make it.' },
    'monitor.bits': { five: 'The eight bits of 5.' },
    'monitor.led': { lit: 'Any value but zero turns the light on.' },

    'operation.bitwise-and': {
      mask: 'A mask: 0x0F has ones at the low four bits, so only those are kept.',
    },
    'operation.bitwise-or': { join: 'Two values without a common 1 put together.' },
    'operation.bitwise-xor': { differ: 'The ones show where 1100 and 1010 differ.' },
    'operation.bitwise-not': {
      byte: 'At 8 bits the high four zeros become ones.',
      wide: 'The same number at 16 bits has eight more zeros, and they turn over too.',
    },
    'operation.bitwise-nand': {
      both: 'Only bit 3 is 1 in both, so only bit 3 of the result is 0.',
    },
    'operation.bitwise-nor': {
      none: 'The ones show where neither has a 1, the high four bits among them.',
    },
    'operation.bitwise-xnor': {
      same: 'The ones show where the two are the same, the high four bits among them.',
    },
    'operation.half-adder': {
      bits: '1 + 1 is binary 10: the sum is 0 and the carry 1.',
      places: 'Each place adds on its own. The sum plus twice the carry is 6 + 3: 5 + 2 × 2.',
    },
    'operation.full-adder': {
      bits: '1 + 1 + 1 is binary 11: the sum is 1 and the carry 1.',
      places: 'Each place adds on its own. The sum plus twice the carry is 6 + 3 + 1: 4 + 2 × 3.',
    },
    'operation.mux': { second: 'SEL is 1, so the input numbered 1 is sent on.' },

    'operation.add': {
      grow: '300 doesn’t fit in 8 bits, so the result has 16.',
      wrap: 'The same sum kept at 8 bits: 300 - 256 is 44, and the carry says that it didn’t fit.',
    },
    'operation.sub': {
      negative: 'The result is below zero, so it is signed.',
      wrap: 'Kept at the width of its unsigned inputs it wraps around, and the borrow says so.',
    },
    'operation.mul': {
      grow: '40000 needs 16 bits.',
      wrap: 'Kept at 8 bits, only the low byte of 40000 is left.',
    },
    'operation.div': {
      fraction: '17 / 5 is 3.4, and the fraction is dropped. The node shows the remainder, 2.',
      negative: '-3.5 goes toward zero, to -3 and not to -4.',
    },
    'operation.mod': {
      rest: '5 goes into 17 three times, and 2 is left.',
      negative: 'The remainder has the sign of the dividend.',
    },
    'operation.negate': {
      sign: 'An unsigned 5 becomes a signed -5.',
      least: 'There is no 128 in 8 signed bits, so the result has 16.',
    },
    'operation.absolute': {
      sign: 'The sign goes, the number stays.',
      least:
        'Kept at 8 bits, -128 has no positive twin: it stays -128, and the overflow flag says so.',
    },
    'operation.min': {
      unsigned: '0xFF is 255 when it is unsigned, so 1 is the smaller.',
      signed: 'The same bits are -1 when they are signed, and now they are the smaller.',
    },
    'operation.max': {
      larger: 'The larger of 7 and 12.',
      mixed: 'One input is signed, so the result is too, and 255 with a sign takes 16 bits.',
    },

    'operation.shift-left': {
      times: 'Two places to the left is the same as times four.',
      lost: 'The top bit is pushed out. The carry keeps the last bit that was.',
    },
    'operation.shift-right': {
      signed: 'A signed -8 is filled with ones at the left and stays negative.',
      unsigned: 'The same bits unsigned are 248. They are filled with zeros: half of 248.',
    },
    'operation.shift-right-unsigned': {
      signed: 'Zeros come in at the left of a signed -8 too, so it becomes a positive 124.',
    },
    'operation.rotate-left': {
      byte: 'The top bit of 0x81 comes back at the bottom.',
      wide: 'At 16 bits the top bit is a 0, and nothing comes around.',
    },
    'operation.rotate-right': {
      byte: 'The lowest bit of 0x81 comes back at the top. The carry is the bit that went around.',
    },
    'operation.popcount': {
      ones: 'Four of the eight bits are 1.',
      negative: 'A 16-bit -1 is sixteen ones.',
    },
    'operation.leading-zeros': {
      one: 'Seven zeros stand above the only 1.',
      zero: 'Without a 1, all eight bits are counted.',
    },
    'operation.trailing-zeros': { eight: 'Three zeros stand below the 1 of binary 1000.' },
    'operation.highest-bit': { top: 'The only 1 of 128 is its top bit, at place 7.' },
    'operation.parity': {
      odd: '7 has three ones, an odd number.',
      even: '5 has two ones, an even number.',
    },
    'operation.bit-test': { set: 'The bit at place 2 of binary 100 is a 1.' },

    'operation.equals': {
      widths: '200 is 200, at 8 bits and at 16.',
      signs: 'Both are 0xFF, but one is -1 and the other 255.',
    },
    'operation.not-equals': { signs: 'Both are 0xFF, but one is -1 and the other 255.' },
    'operation.less-than': {
      signed: 'A signed 0xFF is -1, below 1.',
      unsigned: 'An unsigned 0xFF is 255, above 1.',
    },
    'operation.less-or-equal': { same: '5 isn’t below 5, but it is at most 5.' },

    'operation.sign-extend': {
      negative: 'The top bit of 0x80 fills the new byte, and the result is read as -128.',
    },
    'operation.zero-extend': {
      negative: 'Zeros fill the new byte, so a signed -1 becomes 255.',
    },
    'operation.truncate': {
      low: 'The low byte is kept.',
      signed: 'A signed 200 needs more than 8 bits. Its low byte is read as a signed number: -56.',
    },
    'operation.resize': {
      wider: 'A signed -5 is still -5 at 16 bits: 0xFB becomes 0xFFFB.',
      narrower: '300 doesn’t fit in 8 bits. Its low byte is 44.',
    },
    'operation.as-signed': { byte: 'Eight ones are 255 without a sign and -1 with one.' },
    'operation.as-unsigned': { byte: 'Eight ones are -1 with a sign and 255 without one.' },

    'operation.float-add': {
      exact: 'A sum that binary32 holds exactly.',
      rounded:
        'Neither 0.1 nor 0.2 is exact in binary64, and their sum is rounded again. The inexact flag says so.',
    },
    'operation.float-sub': {
      exact: 'A difference that binary32 holds exactly.',
      infinities: 'Infinity minus infinity has no answer: NaN, with the invalid flag.',
    },
    'operation.float-mul': { exact: 'The signs differ, so the product is negative.' },
    'operation.float-div': {
      third: 'A third has no end in binary. This is the nearest binary32.',
      zero: 'A number divided by zero is infinity, with the divide by zero flag.',
      nan: 'Zero divided by zero has no answer: NaN, with the invalid flag.',
    },
    'operation.float-sqrt': {
      two: 'The nearest binary32 to the root of 2.',
      negative: 'A negative number has no root: NaN.',
    },
    'operation.float-fma': {
      once: '0.1 in binary64 is a little more than 0.1. Multiply and Add round that away and give 0; this rounds only at the end and keeps it.',
    },
    'operation.float-negate': { zero: 'Zero has a sign too: 0 becomes -0.' },
    'operation.float-absolute': { negative: 'The sign goes, the number stays.' },
    'operation.float-min': {
      smaller: 'The smaller of 2.5 and -1.',
      nan: 'With a NaN on either side the result is NaN.',
    },
    'operation.float-max': { larger: 'The larger of 2.5 and -1.' },
    'operation.float-equals': {
      zeros: '0 and -0 have different bits, and they are equal.',
      nan: 'Two NaNs with the same bits, and they aren’t equal.',
    },
    'operation.float-less-than': { below: '-1.5 is below 0.5.' },
    'operation.float-less-or-equal': { same: '2.5 isn’t below 2.5, but it is at most 2.5.' },
    'operation.float-unordered': { nan: 'One of the two is NaN.' },
    'operation.int-to-float': {
      five: 'The integer 5 becomes the float 5, with other bits: 0x40A00000.',
      large: 'binary32 has no 16777217. The nearest one is 16777216, and the inexact flag is 1.',
    },
    'operation.float-to-int': {
      fraction: 'The fraction is dropped, toward zero.',
      large:
        'Ten billion is more than a signed 32-bit integer holds, so it gives the largest one, with the invalid flag.',
    },
    'operation.float-convert': {
      wider: 'The 0.1 of a binary32 isn’t quite 0.1. binary64 shows more of its digits.',
      narrower:
        'The largest binary16 is 65504, so 100000 becomes infinity, with the overflow flag.',
    },
  },
  bitsSheet: {
    title: 'Bits sheet',
    line: 'One integer, bit by bit, with the smaller integers and the colors inside it.',
    picture: '1000 in a 64-bit number, and in its two halves',
    width: {
      title: 'Width',
      text: 'Resolution, at the top left, sets how wide the number is: {{widths}} bits. A wider one gets zeros at the top; a narrower one loses its high bits. The number and each part under it can be signed or unsigned: select it, then press the letter after its width, U or S.',
    },
    operations: {
      title: 'Operations',
      text: 'Press a number and these are the buttons under it. They change that integer alone and leave the bits around it as they are. The ⋮ at their right has all of them, also for an 8-bit integer, where only the first five have room.',
      head: ['Operation', 'Button', 'What it does'],
    },
    formats: {
      title: 'Formats',
      text: 'The lines under each integer. Formats, in the toolbar, says which ones show; you can type in each of them.',
      head: ['Format', 'In the list', 'What it shows'],
    },
    rows: {
      title: 'Rows',
      text: 'The rows under the number cut it into parts: halves, quarters and so on, down to 8 bits. Rows, in the toolbar, says which ones show. LO marks the low half of the integer above, and HI the high one.',
      head: ['Row', 'In the list', 'What it has'],
    },
    buttons: {
      none: '○',
      all: '●',
      random: '⚄',
      'bitwise-not': '~',
      'shift-left': '<<',
      'shift-right': '>>',
      'shift-right-unsigned': '>>>',
      'float-down': '↓',
      'float-up': '↑',
    },
    basesSpan: '{{first}} to {{last}}',
    widths: '{{others}} or {{last}}',
    integerRow: 'Int 8',
    operationTexts: {
      none: 'Every bit becomes 0.',
      all: 'Every bit becomes 1: the largest value unsigned, -1 signed.',
      random: 'Every bit becomes 0 or 1 by chance.',
      'bitwise-not': 'Turns every bit over: 0 becomes 1 and 1 becomes 0.',
      'shift-left':
        'Moves the bits one place to the left. The top bit is lost and a 0 comes in at the right.',
      'shift-right':
        'Moves the bits one place to the right. The lowest bit is lost. A signed integer keeps its top bit, so it keeps its sign; an unsigned one gets a 0.',
      'shift-right-unsigned':
        'Moves the bits one place to the right. The lowest bit is lost and a 0 comes in at the left, also for a signed integer.',
      'float-down':
        'Goes to the next lower number the float format has. The button is there while a float format shows, and steps in the first one.',
      'float-up':
        'Goes to the next higher number the float format has. The button is there while a float format shows, and steps in the first one.',
    },
    formatTexts: {
      bases: {
        name: 'Bases 2 to 64',
        description:
          'The integer’s bits as digits in that base, without a sign. A2 is binary, A8 octal and A16 hexadecimal; the digits go on from 9 to A-Z, a-z, + and /.',
      },
      FLOAT: {
        name: 'Float',
        description:
          'The bits read as a floating-point number: E4M3 at 8 bits, and IEEE 754 binary16, binary32, binary64, binary128 or binary256 at the width of the same size. Wider integers have no such line.',
      },
      BF16: {
        name: 'bfloat16',
        description:
          'The bits of a 16-bit integer read as a bfloat16: the range of a binary32 with fewer digits.',
      },
      E5M2: {
        name: 'E5M2',
        description:
          'The bits of an 8-bit integer read as an E5M2 float: more range than E4M3 and fewer digits, with infinity.',
      },
    },
    rowTexts: {
      integer: {
        name: 'Integers',
        description:
          'The same bits cut into integers of that width. Each has its own sign, operations and formats, and a change in one shows in all.',
      },
      color32: {
        name: 'Color32',
        description:
          'The same bits as 32-bit colors, red in the lowest byte and alpha in the highest.',
      },
    },
    aliases: ['number sheet', 'binary', 'hexadecimal', 'octal', 'bases'],
  },
};

export default texts;
