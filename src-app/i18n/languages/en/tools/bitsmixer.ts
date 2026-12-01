// BitsMixer's own texts. The ops' texts (`ops.<id>`) and the engine's errors (`engine.errors`) join
// them under `tools.bitsmixer` when the tool loads, from src-shared/ops/ (engine/ops.ts)
export default {
  name: 'BitsMixer',
  // The picker (bitsmixer-nodes.md 4.6): a sidebar of the categories with a search box on top
  picker: {
    search: 'Search operations',
    clear: 'Clear the search',
    noMatch: 'Nothing matches “{{query}}”',
    addHint: 'Click to add, or drag onto the sheet',
    // The pins
    pin: 'Pin to the top',
    unpin: 'Unpin',
    pinHint: 'P, or the pin on the right: pin it to the top of the list',
    unpinHint: 'Pinned to the top: P, or the pin, unpins it',
    // An op's operation, found by its names while searching: ADD · Arithmetic
    pick: '{{operation}} · {{op}}',
    // The panel: its edge resizes it, a button closes it to a rail, its groups fold
    close: 'Close the panel',
    open: 'Open the panel',
    resize: 'Resize the panel',
    resizeHint: 'Drag to resize, double-click for the default width',
    fold: 'Fold',
    unfold: 'Unfold',
    count_one: '{{count}} entry',
    count_other: '{{count}} entries',
    groups: {
      pinned: 'Pinned',
      inputs: 'Inputs',
      wiring: 'Wiring',
      monitors: 'Monitors',
      chains: 'Chains',
    },
    // The chains in the picker (bitsmixer-chains.md 5.1): the Chains group, an entry's hover and menu
    chains: {
      inDocument: 'In this document',
      empty: 'No chains yet: + makes one',
      library: 'Library…',
      menu: 'More',
      otherVersion: 'This document: {{words}}',
      anotherVersion: 'another version',
      signature: '{{inputs}} → {{outputs}}',
      uses_one: '{{count}} use in this document',
      uses_other: '{{count}} uses in this document',
      open: 'Open',
      export: 'Export…',
      delete: 'Delete chain',
      deleteUsed_one: 'Used once: {{places}}',
      deleteUsed_other: 'Used {{count}} times: {{places}}',
      deleteOpen: 'It’s open: close it first',
      deleteUsedShort_one: 'Used once',
      deleteUsedShort_other: 'Used {{count}} times',
      deleteOpenShort: 'Chain is open',
      unreadableHolder: 'a chain this BinEye can’t read',
      deleteTitle: 'Delete {{name}}',
      deleteLibraryKeeps: 'Delete {{name}} from this document? The library keeps its own.',
      deleteGone: 'Delete {{name}} from this document? It’s in no library: it will be gone.',
      deleted: '{{name}} was deleted from this document',
      cancel: 'Cancel',
    },
    categories: {
      encode: 'Encode',
      text: 'Text',
      bytes: 'Bytes',
      bits: 'Bits',
      hash: 'Hash',
      cipher: 'Cipher',
      kdf: 'Key derivation',
      pq: 'Post-quantum',
      compress: 'Compress',
      analyse: 'Analyse',
      extract: 'Extract',
      parse: 'Parse',
      bridge: 'Bridge',
      generate: 'Generate',
      list: 'Lists',
      math: 'Math',
    },
    // A category heading's hover: what its ops are
    categoryHints: {
      encode: 'Bytes to text and back: Base64, hex, URL encoding and their kin',
      text: 'Text: its encodings, case, trimming, regular expressions',
      bytes: 'Bytes as bytes: slices, padding, joining, finding, comparing',
      bits: 'Bitwise: AND, OR, XOR, NOT and rotations',
      hash: 'Digests, checksums and MACs',
      cipher: 'Encryption and decryption',
      kdf: 'Keys from passwords and secrets',
      pq: 'Post-quantum key encapsulation and signatures',
      compress: 'Compression and decompression: gzip, zlib, bzip2, XZ, Zstandard',
      analyse: 'Measures of the bytes: entropy, byte frequency',
      extract: 'Things found by scanning bytes that have no known structure: printable strings',
      parse: 'Structured formats read into a tree, and trees written back',
      bridge: 'Between types: numbers and text, bytes and numbers',
      generate: 'Values made from parameters: random bytes, patterns, ranges',
      list: 'Lists of values: made, filtered, sorted, reduced',
      math: 'Arithmetic, comparisons and bit tests on numbers',
    },
  },
  // The encoding control (bitsmixer-nodes.md 4.2): the Input's encoding chip and an op's encoding
  // parameter
  encoding: {
    search: 'Search encodings',
    common: 'Common encodings',
    none: 'No encoding matches “{{query}}”',
    unknown: '{{id}}: an encoding this BinEye doesn’t have',
    groups: {
      unicode: 'Unicode',
      'iso-8859': 'ISO-8859',
      windows: 'Windows',
      mac: 'Mac',
      dos: 'DOS',
      koi8: 'KOI8',
      japanese: 'Japanese',
      chinese: 'Chinese',
      korean: 'Korean',
      thai: 'Thai',
    },
  },
  // A port's type, beside its row and in its glyph's tooltip
  types: {
    bytes: 'bytes',
    text: 'text',
    number: 'number',
    bool: 'bool',
    record: 'record',
    list: 'list',
    image: 'image',
    any: 'any value',
    // A list's type: "list of texts"
    listOf: 'list of {{items}}',
    plural: {
      bytes: 'bytes',
      text: 'texts',
      number: 'numbers',
      bool: 'bools',
    },
  },
  // A port's hover in words ( UI.md, "Ports"): its type, then wired or not
  ports: {
    description: '{{name}}',
    // A type in a hover
    types: {
      bytes: 'bytes',
      text: 'text',
      number: 'a number',
      bool: 'true or false',
      record: 'a record',
      list: 'a list',
      image: 'an image',
      any: 'any value',
      // An output that gives an item of any list (Item at)
      item: 'an item of the list',
      listOf: 'a list of {{items}}',
      // A list's items in a hover: "a list of texts", "a list of true or false" (
      // the type's own words, not the chip's "bools")
      items: {
        bytes: 'bytes',
        text: 'texts',
        number: 'numbers',
        bool: 'true or false',
        record: 'records',
      },
    },
    in: '{{types}} in',
    out: '{{types}} out',
    // An output whose type follows its input's (Replace by regex: bytes or text)
    follows: '{{types}} out, as what goes in',
    // A port among others on its side: "Passed: true or false out"
    named: '{{label}}: {{sentence}}',
    param: '{{label}}: {{types}}',
    free: 'Not wired.',
    wiredFrom: 'Wired from {{source}}.',
    // A wire with a converter that runs on it
    wiredThrough: 'Wired from {{source}}, through {{converter}}.',
    wiredTo: 'Wired to {{targets}}.',
    paramFree: 'Not wired: the value typed here is used.',
    paramWired: 'Wired from {{source}}: its value is used.',
    // A Check letter whose wire was removed, kept while a row uses it
    kept: 'Not wired: its checks wait until something is wired here again.',
    // Past three targets: "Hex view, Text view and 2 more"
    more: '{{count}} more',
    // Words in a list: "bytes, text or a number", "Hex view and Text view"
    comma: ', ',
    or: '{{list}} or {{last}}',
    and: '{{list}} and {{last}}',
    // The canvas's legend (the ? beside its zoom controls)
    legend: {
      button: 'What the ports mean',
      title: 'Ports',
      types: 'The shape is the type',
      // The list row: bytes', text's, a bool's and a number's shapes, each with the list's outline
      lists: 'A list: its item’s shape, outlined',
      state: 'The strength is the wire',
      free: 'Not wired',
      wired: 'Wired',
      sides: 'The colour is the side',
      input: 'An input',
      output: 'An output',
      converter: 'A wire’s converter',
      converterHint:
        'Decode text or Encode text, on a wire between bytes and text: click it for its settings',
    },
  },
  // A number or a bool shown as a value, never as its bytes ( UI.md, "Numbers
  // and bools")
  scalar: {
    // A Hex or Text view's line in place of the bytes
    numberLine: 'Number: {{value}}, {{kind}}',
    numberOnly: 'Number: {{value}}',
    boolLine: 'Bool: {{value}}',
    // The kind under a large value that has none of its own
    boolKind: 'bool',
    numberKind: 'number',
    copy: 'Copy the value',
    numberWhy:
      'A number isn’t bytes: what BitsMixer holds is its value, with its kind (an integer’s width and sign, or binary64), so the view shows that',
    boolWhy: 'A bool isn’t bytes: the view shows its value',
  },
  // Lists ( UI.md, "Lists")
  list: {
    // A list output's strip: "list · 12 texts", then its first item
    summary: 'list · {{items}}',
    items: {
      text_one: '{{formatted}} text',
      text_other: '{{formatted}} texts',
      number_one: '{{formatted}} number',
      number_other: '{{formatted}} numbers',
      bool_one: '{{formatted}} bool',
      bool_other: '{{formatted}} bools',
      // A bytes item has no word of its own: "4 items (bytes)"
      bytes_one: '{{formatted}} item (bytes)',
      bytes_other: '{{formatted}} items (bytes)',
    },
    empty: 'no items',
    emptyItem: 'empty',
    unknownNumber: 'a number kind this BinEye doesn’t know',
    skipped_one: '{{count}} skipped',
    skipped_other: '{{count}} skipped',
    skippedHint_one: '{{count}} item didn’t fit and was left out (Items that don’t fit: Skip)',
    skippedHint_other: '{{count}} items didn’t fit and were left out (Items that don’t fit: Skip)',
    skippedLine: 'Item {{item}}: {{why}}',
    skippedMore: '… and {{count}} more',
    skippedFirst: 'The first one was item {{item}}',
    // An item's error, in a run per item or a match's in Values
    itemError: 'Item {{item}} of {{items}}: {{text}}',
    // The badge of a node that runs per item, beside its title
    each: 'each',
    eachCount: 'each · {{n}}',
    eachHint:
      'Runs once per item: {{ports}} gets a list, so this runs on each item and gives a list on each output. Single values apply to every item; two lists pair by position and must be the same length. An item’s error stops it and names the item',
    progress: '{{done}} of {{items}} items',
    // A chain run per item, on its ring and bar: "Strip PEM and decode: item 312 of 10,000"
    chainProgress: 'item {{item}} of {{items}}',
    // The Hex and Text views on a list: one item at a time
    stepper: '{{item}} / {{n}}',
    previous: 'The item before',
    next: 'The next item',
    stepperHint:
      'A list: one item at a time, its bytes exactly. Join puts them together in one value',
    noItems: 'The list has no items',
    // The Tree view on a list: its bar says the summary; a row's path is its index
    treeRow: '[{{n}}]',
    // A pin on a list's row: its name (its path is the index, [8])
    pinName: 'item {{n}}',
    treeHint: 'A list: an item a row. Pick one to see it in the Hex or Text view of its source',
  },
  nodes: {
    // A parameter wired from a Tree view's pin that has no value: the pin's state
    wired: {
      pin: {
        value: 'value',
        notFound: 'the pin finds nothing',
        noData: 'the pin has no data',
        wrongKind: 'the pin’s value doesn’t fit its type',
        several: 'the pin finds several',
        syntax: 'the pin’s path has an error',
        pending: 'reading the pin…',
      },
      pinHint: 'Wired from a Tree view’s pin: its row there says more, and fixing it fixes this',
    },
    moreOptions: 'More options',
    // A setting that would hide a wired parameter's row
    hidesWired: '{{params}} is wired; remove the wire first',
    fewerOptions: 'Fewer options',
    header: { more: 'More', close: 'Close' },
    // A node's menu: its More button and a right-click on its header
    menu: {
      // Bypass and Repeat on a chain whose definition has no pair (bitsmixer-chains.md 3.3)
      chainNoPair: 'Name a main input and output of the same type in the chain’s properties.',
      chainNoPairShort: 'Needs a main input and output',
      unknownOpShort: 'Unknown operation',
      unknownOpHint: 'This version of BinEye doesn’t know the operation {{op}}.',
      noneCanBypass: 'No eligible nodes',
      noneCanBypassHint: 'None of the selected nodes has a main input and output of the same type.',
      noneCanRepeat: 'No eligible nodes',
      noneCanRepeatHint: 'None of the selected nodes can run again on its own output.',
      emptyQuery: 'Query is empty',
      emptyQueryHint: 'Enter an expression before resetting the query.',
      label: 'Node menu',
      bypass: 'Bypass',
      turnOn: 'Turn on',
      bypassSelected: 'Bypass the {{count}} selected',
      turnOnSelected: 'Turn on the {{count}} selected',
      repeat: 'Repeat…',
      repeatSelected: 'Repeat the {{count}} selected…',
      // A Query node's: back to the record's root
      resetQuery: 'Reset expression',
    },
    unknownOp: 'This version of BinEye doesn’t know {{op}}',
    file: {
      title: 'File',
      description:
        'A file from your computer: kept in the sheet up to 16 MiB, linked where it is above',
      choose: 'Choose a file…',
      replace: 'Choose another…',
      none: 'No file chosen',
      absent: 'This File’s file isn’t in the document: choose one',
      output: 'The file’s bytes',
      failed: 'The file couldn’t be opened: {{message}}',
      embedded: 'in the sheet',
      linked: 'linked',
    },
    // The Number and List inputs
    numberInput: {
      title: 'Number',
      description:
        'One number you type, as the calculator does: an integer of a width (8 to 1024 bits), signed or not, in decimal or hex (0x, 0b, 0o typed are read too), or a 64-bit float',
      output: 'The number',
      kind: 'Kind',
      integer: 'Integer',
      float: 'Float',
    },
    listInput: {
      title: 'List',
      description:
        'Items you type or paste, one a line: texts, numbers, bools (true or false) or bytes as hex. A large paste is kept in the document',
      output: 'The list of the items',
      placeholder: 'One item a line',
      absent: 'This List’s items aren’t in the document: type new ones',
      newlineHint:
        'Each line is an item, so a text with a line break in it can’t be typed here: type it as one text in an Input and Split it',
    },
    // The Reroute: a wire's dot
    reroute: {
      title: 'Reroute',
      description:
        'A dot a wire passes through: bend a long wire, or split one wire to several nodes. Its menu turns it and says which way its sockets face; deleting it lets the wire through',
      delete: 'Delete reroute',
    },
    input: {
      title: 'Input',
      description: 'Bytes or text you type or paste, or a small file copied in: kept in the sheet',
      value: 'Value',
      output: 'The bytes typed in',
      empty: 'Click to type or paste bytes',
      load: 'Load file…',
      clear: 'Clear',
      loaded: 'from {{name}}',
      tooLarge:
        'An Input takes files up to {{max}}; {{name}} is {{size}}. Use a File node to link it',
      emptyHex: 'Type hex, or paste',
      emptyText: 'Type text, or paste',
      hexLabel: 'The bytes, as hex: type hex digits, or text in the text column',
      textLabel: 'The bytes, as {{encoding}} text',
      hex: 'Hex',
      text: 'Text',
      textTooLarge: 'Text takes values up to {{max}}; this one is edited in Hex',
      encoding: 'The text’s encoding',
      insertOn: 'Insert: typing adds bytes (the Insert key types over them again)',
      copy: 'Copy',
      copyHex: 'Copy the bytes as hex',
      copyText: 'Copy the text ({{encoding}})',
      copyTooLarge: 'Too large to copy whole: select a range, and copy it (Ctrl+C)',
      pastedText: 'Not hex, so it was pasted as UTF-8 text',
      badText_one:
        'One byte isn’t valid {{encoding}}: marked. Typing replaces the bytes with the text',
      badText_other:
        '{{count}} bytes aren’t valid {{encoding}}: marked. Typing replaces the bytes with the text',
      cantHold: '{{encoding}} can’t hold {{chars}}: the value keeps its last bytes until it can',
      largeEdit: 'A large edit: the nodes after it follow once it’s written into the sheet',
      loading: 'Reading…',
      resize: 'Drag to resize',
      // Its source isn't in the document: typing gives it a new, empty value
      absent: 'This Input’s value isn’t in the document: type a new one or load a file',
      // A state with no words of its own (never expected): the state's name, never nothing
      noValueState: 'No value ({{state}})',
    },
    opaque: {
      hint: 'This version of BinEye doesn’t know this node ({{type}}): it’s kept as it is',
      newer:
        'This node ({{type}}) is from a newer BinEye (its version {{version}}): it’s kept as it is',
    },
    hex: {
      title: 'Hex view',
      description: 'Shows the bytes of the value wired into it, as offsets, hex and text',
      input: 'The value to show',
      goTo: 'Go to offset…',
      goToHint: 'An offset in hex (0x1f00) or decimal (7936)',
      goToBad: 'Not an offset: hex (0x1f00) or decimal (7936)',
      viewOnly: 'A view of the value wired into it: it shows bytes, it doesn’t take them',
      start: 'Start',
      end: 'End',
      noInput: 'Wire a value into it',
      size: '{{size}}',
      sizeSoFar: '{{size}} so far',
      at: 'Offset {{offset}}',
      resize: 'Drag to resize',
      loading: 'Reading…',
    },
    // The Entropy view
    entropy: {
      title: 'Entropy view',
      description:
        'A graph of the entropy of each block of the value wired into it, or of its byte frequency: where packed, compressed or encrypted data is',
      input: 'The bytes to graph',
      viewOnly: 'A view of the value wired into it: it measures the bytes, it doesn’t change them',
      modes: {
        entropy: 'Entropy',
        frequency: 'Frequency',
      },
      modeHint:
        'Entropy: each block’s entropy, 0 to 8 bits per byte (text is about 4 to 5, compressed or encrypted data close to 8). Frequency: how many bytes of each value, 0x00 to 0xFF',
      blockSize: 'Block',
      blockSizeHint:
        'The bytes in a block: 16 to 16 MiB (4,096 by default). A block of n bytes shows at most log2(n) bits per byte',
      blockBad: 'A size in bytes, 16 to 16,777,216 (or 4k, 64k, 1m)',
      whole: '{{entropy}} bits per byte',
      wholeHint: 'The whole value’s entropy',
      blocks_one: '{{count}} block',
      blocks_other: '{{count}} blocks',
      counting: 'Measuring… {{done}}',
      blockAt: '{{from}}–{{to}}: {{entropy}} bits per byte',
      blocksSame: '{{from}}–{{to}}: {{entropy}} bits per byte ({{blocks}} blocks)',
      blocksAt: '{{from}}–{{to}}: {{min}} to {{max}} bits per byte ({{blocks}} blocks)',
      byteAt: '{{byte}}{{char}}: {{times}} ({{share}})',
      distinct_one: '{{count}} value of 256',
      distinct_other: '{{count}} values of 256',
      clickHint: 'Click a block to mark its bytes in a Hex view of the same value',
      noInput: 'Wire bytes into it',
      empty: 'The value is empty: no blocks',
      resize: 'Drag to resize',
      loading: 'Measuring…',
    },
    // The text monitor
    text: {
      title: 'Text view',
      description:
        'Shows the value wired into it as text, with line numbers: a text value, or bytes in the encoding you pick',
      input: 'The value to show',
      viewOnly: 'A view of the value wired into it: it shows text, it doesn’t change it',
      encoding: 'The encoding the bytes are shown in (the value doesn’t change)',
      textIsUtf8: 'A text value is UTF-8: it shows as it is',
      /** Auto: the picker's chip, and the bar's trigger for each answer */
      auto: 'Auto',
      autoFound: 'Auto: {{encoding}}',
      autoNothing: 'Auto: UTF-8, nothing detected',
      autoUnreadable: 'Auto: UTF-8, {{encoding}} isn’t read here',
      autoFoundHint:
        'Detected from the first 64 KiB by Detect encoding: {{encoding}}. A Detect encoding node shows why. Choose an encoding to set one',
      autoNothingHint:
        'Detect encoding names no encoding for the first 64 KiB (no encoding reads them as text without errors or control characters), so they’re shown as UTF-8. Choose an encoding to set one',
      autoUnreadableHint:
        'Detect encoding named {{encoding}}, which this view can’t decode, so the bytes are shown as UTF-8',
      autoChipHint: 'Detect the encoding from the first 64 KiB, again whenever the value changes',
      lines_one: '{{count}} line',
      lines_other: '{{count}} lines',
      counting: 'Counting lines… {{done}} of {{size}}',
      offsetsShown:
        'Lines aren’t counted this far yet: the gutter shows byte offsets until they are',
      goTo: 'Go to line…',
      goToHint: 'A line number, or a byte offset in hex (0x1f00)',
      goToBad: 'Not a line: a number from 1, or an offset in hex (0x1f00)',
      copy: 'Copy',
      copySelection: 'Copy the selected text (Ctrl+C)',
      copyAll: 'Copy the text (Ctrl+C); drag to select part of it',
      copyTooLarge: 'Too large to copy whole: select a part of it (at most {{max}})',
      copied: 'Copied',
      start: 'Start',
      end: 'End',
      noInput: 'Wire a value into it',
      loading: 'Reading…',
      resize: 'Drag to resize',
    },
    // Decode text on Detect
    // List archive and Extract file on Detect: the strip's note and its hover
    archive: {
      found: 'found: {{format}}',
      formats: {
        zip: 'ZIP',
        'tar-ustar': 'tar (ustar)',
        'tar-gnu': 'tar (GNU)',
        '7z': '7z',
        rar4: 'RAR (1.5 to 4.x)',
        rar5: 'RAR5',
      },
      hint: {
        zip: 'Detect found a ZIP’s end record, where its index ends. Choose ZIP to keep it so',
        'tar-ustar':
          'Detect found a tar header at 0, ustar’s magic and its checksum right. Choose tar to keep it so',
        'tar-gnu':
          'Detect found a tar header at 0, GNU’s magic and its checksum right. Choose tar to keep it so',
        '7z': 'Detect found 7z’s signature at 0. Choose 7z to keep it so',
        rar4: 'Detect found the signature of RAR 1.5 to 4.x at 0. Choose RAR to keep it so',
        rar5: 'Detect found RAR5’s signature at 0. Choose RAR to keep it so',
      },
    },
    detect: {
      detected: 'detected: {{encoding}}',
      title: 'Detected from the first 64 KiB, best first',
      fix: 'Click to set the encoding to {{encoding}}: it stops detecting',
      hint: 'A click sets that encoding; Detect encoding gives these as a record',
    },
    // A regex op's pattern: the field, its templates' menu
    regex: {
      templates: {
        button: 'Templates',
        title: 'Click one to fill in the pattern and its flags; you can edit it after',
        groups: {
          comments: 'Comments',
          data: 'Data',
        },
        flags: 'with {{flags}}',
        flag: {
          ignoreCase: 'Ignore case',
          multiLine: 'Multi-line',
          dotAll: 'Dot matches newline',
        },
      },
      placeholder: 'A pattern, or a template from the menu',
    },
    // The Query node's own field: the op's texts are its texts.en.json
    // A parser's Comments output: its port's row
    comments: {
      count_one: '{{n}} comment',
      count_other: '{{n}} comments',
    },
    query: {
      label: 'Query',
      hint: 'A JSONPath (RFC 9535) that finds values in the tree, such as $.items[*].name; on an XML tree an XPath 1.0, such as //book[price>30]/title, where a name with no prefix is in the root element’s default namespace (so /project/version finds a pom.xml’s version); on an HTML tree a CSS selector, such as table tr:nth-child(2n) td, or an XPath when it starts with /, ( or a function (//a/@href, count(//a)): CSS selects elements, XPath attributes and texts too. Typed live: the count follows; a mistake is underlined where it is',
      matches_one: '{{n}} match',
      matches_other: '{{n}} matches',
      lastValid: 'the last valid query’s',
      // while the record's format isn't known yet, the field shows no root
      rootPending: 'The record’s root',
      // a stored `$` on an XML or HTML tree, and the way back to the root
      jsonRootFix: 'Reset expression goes back to the root, /',
      jsonRootReset: 'Reset expression',
      examples: {
        button: 'Examples',
        title: 'Click one to put it in the field',
        items: {
          member: 'a member of a member',
          each: 'a member of every item',
          anywhere: 'every id, at any depth',
          slice: 'the first three items',
          last: 'the last item',
          filter: 'the items whose price is under 10',
          filterFirst: 'the items whose first tag is x',
          // YAML's (a compose file's shape) and TOML's (a pyproject's),
          yamlMember: 'a member of a member',
          yamlEach: 'every service’s image',
          yamlAnywhere: 'every image, at any depth (aliases followed)',
          yamlFirst: 'the first of a list',
          yamlFilter: 'the services that restart always',
          yamlDocument: 'the first document (Document: All)',
          tomlMember: 'a key of a table',
          tomlEach: 'every item of an array',
          tomlAnywhere: 'every version, at any depth',
          tomlLast: 'the last table of an array of tables ([[…]])',
          tomlFilter: 'the names of the tables whose size is over 1000',
          xmlPath: 'every book’s title, step by step from the root',
          xmlFilter: 'the titles of the books whose price is over 30',
          xmlAttribute: 'the book whose id attribute is 42',
          xmlCount: 'how many books there are (a number)',
          xmlRootAttribute: 'the root element’s version attribute',
          xmlLast: 'the last book',
          xmlLocalName: 'every path element, whatever its namespace (an SVG’s)',
          // HTML's: CSS selectors, and one XPath
          htmlLinks: 'every link to an https address',
          htmlRows: 'every second row of a table',
          htmlHas: 'the articles with an image in them',
          htmlNot: 'the items but the first',
          htmlXPath: 'how many links there are (XPath: it starts with a function)',
        },
      },
    },
    tree: {
      title: 'Tree view',
      description:
        'Shows a parsed tree (a parser’s output) folded, a page at a time, and gives out the values you pin',
      input: 'The tree to show: a parser’s output (a record), such as Parse JSON’s',
      viewOnly: 'A view of the tree wired into it: pins give its values out, nothing changes it',
      items_one: '{{count}} item',
      items_other: '{{count}} items',
      // The file's comments as rows, from the row menu
      showComments_one: 'Show the comment',
      showComments_other: 'Show the {{n}} comments',
      hideComments_one: 'Hide the comment',
      hideComments_other: 'Hide the {{n}} comments',
      commentRow:
        'A comment in the file: {{size}} bytes at {{offset}}. Not in the tree: no path finds it',
      // The bar's action
      queryAction: 'Query…',
      queryActionHint:
        'A new Query node on this tree, its expression the root: type a JSONPath (an XPath on XML, a CSS selector or an XPath on HTML) to find values',
      noInput: 'Wire a tree into it: a parser’s output, such as Parse JSON’s',
      pickerNote: 'Wire it after a parser',
      // The picker's hover: the parsers there are, named from the ops (it grows as parsers come)
      pickerParsers_one:
        'Wire it after a parser, which reads text into a tree. The parser: {{parsers}}',
      pickerParsers_other:
        'Wire it after a parser, which reads text into a tree. The parsers: {{parsers}}',
      notRecord: 'This value isn’t a tree',
      loading: 'Reading…',
      row: 'Loading…',
      members_one: '{{count}} member',
      members_other: '{{count}} members',
      itemsCount_one: '{{count}} item',
      itemsCount_other: '{{count}} items',
      duplicate:
        'A later member of this object has the same name: a path by name finds the last one',
      loneSurrogate: 'This string has a lone surrogate (\\uD800 alone): it reads as U+FFFD',
      noSelection: 'Select a row to see its path',
      // XML
      xml: {
        document: 'the document',
        defaulted: 'Supplied by the DTD’s ATTLIST: its value is the declaration’s default',
        cdata: 'A CDATA section: its text is as written, no reference read',
        comment: 'A comment',
        pi: 'A processing instruction',
        doctype: 'The doctype: read, never fetched (no external DTD is loaded)',
        showSpace: 'Show the white space between elements',
        hideSpace: 'Hide the white space between elements',
        noPath:
          'No XPath names this row: the doctype isn’t an XPath node, and a row past its 4,096th sibling isn’t written',
      },
      // HTML
      html: {
        implied: 'implied',
        impliedHint:
          'The source doesn’t write this element: the parser put it in, as browsers do (its range is empty, where it was inserted)',
        moved: 'moved',
        movedHint:
          'The parser put this node away from where its bytes are, as browsers do (foster parenting out of a table, or misnested tags repaired): it keeps its own bytes',
        copy: 'copy',
        copyHint:
          'A copy the parser made of a formatting element (<b>, <i>, <a>, …) to repair misnested tags: its bytes are the original’s start tag',
        svg: 'SVG',
        math: 'MathML',
        foreign: 'An element in the {{ns}} namespace: its names keep their case',
      },
      // YAML and TOML
      format: 'The format the tree was read from',
      documents: 'document 1 of {{n}}',
      documentsHint:
        'The YAML holds several documents (each after ---): this is the first. Parse YAML’s Document: All shows them all, as an array',
      alias: 'A YAML alias: it points back at its anchor’s value, shown after the arrow',
      anchor: 'A YAML anchor: an alias (*name) may point back at this value',
      tag: 'A YAML tag BitsMixer keeps but doesn’t apply: the value is read as written',
      complexKey:
        'This name is a mapping or a list (YAML’s complex key): no path can name it, so it can’t be pinned or queried',
      complexKeyPin:
        'It can’t be pinned: a name on its way is a mapping or a list, which no path can name',
      date: {
        '1': 'A date and time with an offset (TOML’s offset date-time)',
        '2': 'A date and time with no offset (TOML’s local date-time)',
        '3': 'A date (TOML’s local date)',
        '4': 'A time of day (TOML’s local time)',
      },
      path: 'The selected row’s path (RFC 9535’s normalized path; an XML or HTML tree’s, its XPath)',
      copyPath: 'Copy the path',
      copied: 'Copied',
      // Copying a row's or a pin's value
      copy: {
        value: 'Copy value',
        json: 'Copy as JSON',
        asWritten: 'Copy as written',
        key: 'Copy key',
        path: 'Copy path',
        xpath: 'Copy XPath',
        css: 'Copy as CSS selector',
        name: 'Copy name',
        button: 'Copy the value (right-click for more)',
        done: {
          value: 'Value copied',
          json: 'JSON copied',
          asWritten: 'Copied as written',
          key: 'Key copied',
          path: 'Path copied',
          css: 'CSS selector copied',
        },
        tooLarge: 'Too large to copy: more than {{max}}',
        nothing: 'Nothing to copy: the pin has no value',
      },
      // A row's menu: queries made from the row, into a Query node
      query: {
        new: 'Query: a new Query node',
        into: 'Query: into {{node}}, the one you used last',
        value: 'This value',
        like: 'All like this, every item of {{array}}',
        likeAll: 'All like this, every item of every array',
        where: 'Where {{member}} is {{value}}',
        whereBelow: 'Where {{member}} is {{value}}, then its {{member}}',
        named: 'Everything named “{{name}}”',
        // HTML: CSS selectors, then the XPath ones
        cssValue: 'This element (CSS)',
        cssLike: 'All like it (CSS)',
        cssWhere: 'Elements whose {{member}} is {{value}} (CSS)',
        cssNamed: 'Every <{{name}}> (CSS)',
        error: 'refused',
      },
      range: 'Its bytes: {{size}} at {{offset}}',
      rangeHint: 'Where the selected value is in the parsed bytes: its offset and its length',
      // A record an op built about its input: Parse media, List archive, Strings, …
      built: {
        record: 'Record',
        chipHint:
          'A tree {{op}} built about its input: its names and most of its values are the op’s words, not text read from the input',
        chipHintNone:
          'A tree an op built about its input: its names and most of its values are the op’s words, not text read from the input',
        size: 'The tree as JSON (the number its port shows): {{size}}',
        from: 'from {{size}} of {{format}}',
        fromText: 'from {{size}} of text',
        fromBytes: 'from {{size}} of input',
        fromHint: 'What {{op}} read: its input, {{size}}',
        made: 'Not in the input: {{op}} wrote it',
        madeNone: 'Not in the input: the op wrote it',
        madeHint:
          'A value the op wrote (a warning, a name, a computed field): its bytes aren’t in the input, so a Hex view of the input has nothing to mark. A row whose bytes are in the input marks them',
      },
      resize: 'Drag to resize',
      keys: 'Arrows move, Left and Right fold and unfold, Home and End go to the first and last row',
      stale: 'Showing the tree before the last change, until the new one is read',
      pins: {
        title: 'Pins',
        none: 'Pin a row (its pin button) to give its value out on a port',
        port: 'The pinned value: its port keeps its wires whatever its path finds',
        notFound:
          'Not in this data: the path finds nothing. Wires stay, and what they feed waits. Edit the path, or drag the pin onto a row',
        noData: 'No data: nothing is wired in, or the parse failed. Wires stay',
        pending: 'Reading…',
        pathHint: 'The pin’s JSONPath (RFC 9535): click to edit it',
        // A pin on a list's row: its path is the item's index
        indexHint:
          'The item’s index, from 0; a negative one counts from the end ([-1] is the last): click to edit it',
        indexBad:
          'Not an index: a list’s pin is the item’s index in brackets, [8], or [-1] for the last',
        itemTypeHint: 'An item of the list: its type is the list’s items’',
        typeHint: 'What the port gives: change it here',
        types: {
          text: 'text',
          number: 'number',
          bool: 'bool',
          record: 'tree',
          bytes: 'raw bytes',
          // An array's items as a list
          'list<text>': 'list of text',
          'list<number>': 'list of numbers',
          'list<bool>': 'list of bools',
          'list<bytes>': 'list of raw bytes',
        },
        useFirst: 'use the first',
        makeQuery: 'Make it a Query',
        makeQueryHint: 'Adds a Query node with this path, which gives every match; the pin stays',
        remove: 'Remove the pin (and its wires)',
        dragHint: 'Not in this data: drag it onto a row to point it there (its wires stay)',
        askTitle: 'Pin this array item',
        byPosition: 'By position',
        byKey: 'By key',
        noKey: 'no id or name member',
      },
    },
    // The Check monitor ( UI.md, "The Check monitor")
    check: {
      title: 'Check',
      description:
        'Checks the values wired into it, each row passed or failed: a value, its size or length, a list’s items, a path in a tree, against a value you type or another input. Gives out whether every check passed, and how many didn’t',
      viewOnly: 'Checks the values wired into it: it changes nothing, and gives out its results',
      inputs: {
        title: 'Inputs',
        port: 'An input: any value. Wire one here and add checks on it',
        add: 'Wire anything here: it becomes input {{input}}',
        kept: '{{input}} isn’t wired: its checks aren’t checked until something is wired here again',
        none: 'Wire values into the ports on the left, then add checks on them',
        noValue: 'no value',
      },
      outputs: {
        passed: 'passed',
        passedHint: 'True when every check passed (a check not checked doesn’t pass)',
        failures: 'failures',
        failuresHint: 'How many checks didn’t pass: failed, or not checked',
      },
      summary: {
        counted: '{{passed}} of {{total}} passed',
        notChecked_one: '{{count}} not checked',
        notChecked_other: '{{count}} not checked',
        running: 'checking…',
        none: 'No checks yet',
        off_one: '{{count}} off',
        off_other: '{{count}} off',
      },
      add: 'Add a check',
      addHint: 'A new check on the first input’s value; its test is picked next',
      full: '{{max}} checks: the most a Check monitor has',
      noInputToCheck: 'Wire an input first: a check is on an input',
      props: {
        value: 'value',
        size: 'size',
        length: 'length',
        count: 'count',
        first: 'first',
        last: 'last',
        item: 'item {{n}}',
        items: 'each item',
        path: 'path',
        matches: 'match count',
      },
      propHints: {
        value: 'The value itself',
        size: 'Its size in bytes (a text’s UTF-8 bytes)',
        length: 'Its length in code points, as the text ops count characters',
        count: 'How many items the list has',
        first: 'The list’s first item',
        last: 'The list’s last item',
        item: 'One item, by its index (negative from the end, as Item at’s)',
        items: 'Each item: the test runs on every one, and all, any, none or exactly n decides',
        path: 'The values a path finds (a JSONPath; an XPath on XML; a CSS selector or an XPath on HTML): the test runs on each',
        matches: 'How many values the path finds',
      },
      tests: {
        eq: '=',
        ne: '≠',
        lt: '<',
        le: '≤',
        gt: '>',
        ge: '≥',
        within: '≈ within',
        contains: 'contains',
        starts: 'starts with',
        ends: 'ends with',
        matches: 'matches',
        isNumber: 'is number',
        empty: 'is empty',
        exists: 'exists',
        missing: 'is missing',
        ofType: 'is of type',
        utf8: 'is valid UTF-8',
      },
      testHints: {
        eq: 'Equal. Numbers by value, as Compare does (an integer and a float exactly); texts and bytes byte by byte; bools',
        ne: 'Not equal, as = compares',
        lt: 'Less than: numbers by value, texts by code points (as Sort orders them)',
        le: 'Less or equal: numbers by value, texts by code points',
        gt: 'Greater than: numbers by value, texts by code points',
        ge: 'Greater or equal: numbers by value, texts by code points',
        within:
          '|a − b| ≤ the tolerance: two integers exactly, with a float among them in binary64. A sum of prices is often not exactly its written total',
        contains:
          'Contains it anywhere: texts by code points (Ignore case by simple case folding), bytes byte by byte',
        starts: 'Starts with it: only the start is read',
        ends: 'Ends with it: only the end is read',
        matches: 'Matches a regex (RE2), anywhere in the text unless it’s anchored',
        isNumber: 'Text to number would read it, with the reader’s marks',
        empty: 'Size 0, or no items',
        exists: 'The path finds at least one value',
        missing: 'The path finds nothing',
        ofType: 'Each value the path finds is of this kind',
        utf8: 'No invalid UTF-8: Decode text would read it without a replacement character',
      },
      quant: {
        all: 'all',
        any: 'any',
        none: 'none',
        exactly: 'exactly {{n}}',
      },
      quantHints: {
        all: 'Every item passes. An empty list passes',
        any: 'At least one item passes. An empty list fails',
        none: 'No item passes. An empty list passes',
        exactly: 'Exactly this many items pass',
      },
      quantHint: 'How the items decide: all, any, none or exactly n',
      itemTypes: {
        text: 'as text',
        number: 'as numbers',
        bool: 'as bools',
        bytes: 'as raw bytes',
      },
      itemTypeHint: 'How the path’s values are read: as Query’s Values reads them',
      kinds: {
        string: 'string',
        number: 'number',
        bool: 'bool',
        null: 'null',
        object: 'object',
        array: 'array',
        element: 'element',
        attribute: 'attribute',
        text: 'text',
        comment: 'comment',
      },
      what: 'What to check: an input, or a part of it',
      is: 'The test: only the ones its type has',
      against: 'What to compare with: a value you type, or another input',
      typed: {
        placeholder: 'type a value',
        number: 'a number, as Text to number reads it',
        text: 'a text',
        hex: 'Hex',
        asText: 'Text',
        formHint:
          'Type the bytes as hex (89 50 4E 47; spaces and 0x are fine) or as text (its UTF-8 bytes)',
        true: 'true',
        false: 'false',
        input: 'Another input',
        value: 'A value',
        tolerance: 'Tolerance',
        toleranceHint: 'How far apart they may be, as Text to number reads it: 0.005, 1e-9, 2',
        count: 'How many',
        index: 'Index',
        ignoreCase: 'Ignore case',
        ignoreCaseHint:
          'Upper and lower case match, by Unicode’s simple case folding: every script (Ä and ä, Σ and σ, Д and д), one character to one (ß and SS differ), no locale. < and > compare the folded text',
        ignoreAsciiCase: 'Ignore ASCII case',
        ignoreAsciiCaseHint:
          'A–Z match a–z, and nothing else: bytes aren’t text, so É and é still differ. To compare bytes as Unicode text, decode them first (Decode text) and check the text',
        ignoringCase: '(ignoring case)',
        ignoringAsciiCase: '(ignoring ASCII case)',
        reader: 'Read as',
        mark: 'Decimal mark',
        group: 'Group separator',
        as: 'As',
        pathLabel: 'Path',
        empty: '—',
      },
      states: {
        passed: 'Passed',
        failed: 'Failed',
        notChecked: 'Not checked',
        running: 'Checking',
        off: 'Off: kept, not counted',
      },
      why: {
        notWired: '{{input}} isn’t wired',
        noValue: '{{input}} has no value',
        noProp: '{{input}} is {{type}}: it has no {{prop}}',
        noTest: '{{input}} is {{type}}: “{{test}}” doesn’t apply',
        types: '{{input}} is {{type}} and {{other}} is {{otherType}}: types are strict',
        typesNumber:
          '{{input}} is {{type}} and {{other}} is {{otherType}}: use “is number”, or convert the text with Text to number first',
        noAgainst: 'Nothing to compare with: type a value',
        notHex: '“{{text}}” isn’t hex: two digits a byte, spaces and 0x allowed',
        noCount: 'Type how many items should pass',
        typedOnly: '“{{test}}” compares with a typed value',
        sourceFailed: '{{input}}’s value failed: {{message}}',
      },
      words: {
        not: '{{left}} is not {{test}} {{right}}',
        notWithin: '{{left}} is not within {{tolerance}} of {{right}}',
        item: 'item {{n}} of {{count}}: {{words}}',
        is: 'is',
        noneOf: 'none of {{count}} items {{test}}',
        noneOfEmpty: 'the list is empty: no item {{test}}',
        someOf: 'item {{n}} of {{count}} {{test}}, and none should',
        exactly: '{{found}} of {{count}} items pass, not {{n}}',
        differ: 'differ at byte 0x{{at}}: {{a}}, not {{b}}',
        shorter: '{{a}} bytes, not {{b}}: equal for the first {{same}}',
        startsNot: 'starts with {{found}}, not {{want}}',
        endsNot: 'ends with {{found}}, not {{want}}',
        startsNotText: '{{left}} doesn’t start with {{right}}',
        endsNotText: '{{left}} doesn’t end with {{right}}',
        containsNot: '{{want}} isn’t in it',
        matchesNot: '{{left}} doesn’t match',
        notNumber: '{{left}} isn’t a number',
        notEmpty: '{{left}}, not empty',
        missingPath: 'the path finds nothing',
        foundPath_one: 'the path finds {{count}} value',
        foundPath_other: 'the path finds {{count}} values',
        ofTypeNot: '{{left}} is {{found}}, not {{want}}',
        notUtf8: 'isn’t valid UTF-8',
        bool: '{{left}} is {{value}}',
        size: '{{size}} bytes',
        cut: '{{text}}… ({{size}})',
      },
      menu: {
        open: 'More',
        rename: 'Name…',
        duplicate: 'Duplicate',
        moveUp: 'Move up',
        moveDown: 'Move down',
        disable: 'Turn off',
        enable: 'Turn on',
        remove: 'Remove',
      },
      nameHint: 'Double-click to name this check: the name shows instead of its words',
      dragHint: 'Drag to move this check (Escape cancels)',
      resize: 'Drag to resize',
      clickHint: 'Click to mark the value that decided it in the views showing it',
    },
  },
  // Bypass (bitsmixer-nodes.md 2.10)
  bypass: {
    // Why an op can't be bypassed, in its greyed menu item: its types (“bytes in, record out”)
    types: '{{from}} in, {{to}} out',
    typesHint: 'The main input takes {{from}} and the main output gives {{to}}.',
    noInput: 'This operation has no input to pass on.',
    noInputShort: 'Needs an input',
    ports: 'This operation needs a main input and output to pass a value through.',
    portsShort: 'Needs a main input and output',
    // The quiet notice after toggling a selection with nodes that can't be bypassed
    skipped_one: '1 node skipped: it can’t be bypassed',
    skipped_other: '{{count}} nodes skipped: they can’t be bypassed',
    // A bypassed node's other outputs (Query's count)
    noValue: 'no value while bypassed',
    // A document bypasses a node whose op can't be (a hand edit, a later spec)
    broken: 'Bypassed, but it can’t be ({{reason}}): it gives no value until it’s turned on',
  },
  // Repeat ( bitsmixer-nodes.md 2.7): the op runs again on its own output
  repeat: {
    // Why an op can't repeat, in its greyed menu item: bypass's reasons, or this one
    impure: 'This operation can give a different output on each run.',
    impureShort: 'Output varies',
    // A document repeats a node whose op can't (a hand edit, a later spec)
    broken: 'Repeats, but it can’t ({{reason}}): it gives no value until repeat is off',
    skipped_one: '1 node skipped: it can’t repeat',
    skipped_other: '{{count}} nodes skipped: they can’t repeat',
    // The popover by the node
    title: 'Repeat',
    until: 'Until',
    untilFails: 'It fails',
    untilSame: 'Nothing changes',
    untilCount: 'N times',
    untilFailsHint: 'Again until a pass gives an error: the last good pass is the output',
    untilSameHint: 'Again until a pass gives back what it was given',
    untilCountHint: 'Exactly Max passes',
    max: 'Max',
    maxHint: 'The most passes. Reaching it stops the run, with the last pass kept',
    // the size limit, typed as digits, 0x hex or a size with a unit
    size: 'Size limit',
    sizeHint:
      'The largest pass kept: a pass over it stops the run, with the pass before it kept. Doubled and halved by the arrows',
    sizeDefault: 'Default ({{size}})',
    sizeDefaultHint: 'Empty: the larger of 64 MiB and 4 times the input',
    sizeExact: '{{bytes}} bytes',
    sizeRange: 'A size from {{min}} to {{max}}: digits, 0x hex, or a number with B, KiB, MiB, GiB',
    text: 'Stop at readable text',
    textHint:
      'Also stop before a pass whose output isn’t readable text (UTF-8, no control characters but tab and line breaks). Plain words can be valid Base64, so a decode can go one pass too far',
    remove: 'Remove repeat',
    // The header's badge
    badge: '×{{count}}',
    badgeIdle: '×',
    badgeHint: 'Repeats: click for its passes',
    // The result strip, when the node gives another pass than the last
    passNote: 'pass {{pass}} of {{of}}',
    pastNote: 'pass {{of}} of {{of}}: no pass after it',
    // The status popover
    running: '{{node}}: pass {{pass}}',
    runningOf: '{{node}}: pass {{pass}}, {{done}} of {{total}}',
    stop: {
      fails: 'Pass {{pass}} failed, so pass {{last}} is the last: {{error}}',
      same: 'Pass {{pass}} changed nothing, so pass {{last}} is the last',
      text: 'Pass {{pass}} isn’t readable text, so pass {{last}} is the last',
      textFirst: 'Pass 1 isn’t readable text: it’s given as it is',
      sameFirst: 'Pass 1 changed nothing',
      count: '{{last}} passes, as set',
      time: 'Stopped at the time limit after {{last}} passes',
      error: 'Pass {{pass}} failed: {{error}}',
      other: 'Stopped after {{last}} passes',
    },
    limit: 'Stopped at {{max}} passes, this node’s limit: it gives the last of them',
    sizeLimit:
      'Pass {{pass}} would be over {{size}}, this node’s size limit, so pass {{last}} is the last',
    // until it fails, only on an op that can fail
    neverFails: '{{op}} accepts any input, so it never fails',
    // A chain with nothing inside that fails on its input
    chainNeverFails: 'Nothing inside {{chain}} fails on its input, so it never fails',
    // A pass's error in a chain repeating, before the error's words
    passError: 'Pass {{pass}}: {{text}}',
    failsWith: 'Again until a pass gives an error. {{param}} decides which inputs fail',
    neverFailsBroken:
      'Repeats until it fails, but {{op}} accepts any input, so it never fails: it gives no value until repeat is changed',
    // The popover's buttons: its choices are a draft until one is pressed
    apply: 'Apply',
    start: 'Repeat',
    raise: 'Run with 10×',
    pass: 'Pass {{n}}',
    notUsed: 'not used',
    last: 'Last',
    lastHint: 'Give the last pass again, whichever it is',
    passHint: 'Give this pass',
    more_one: '1 more pass',
    more_other: '{{count}} more passes',
  },
  // The result strip (4.1): the size and the first bytes
  formatBadge: {
    label: 'Detected formats',
    definitive: 'Definitive · {{offset}}',
    strong: 'Strong · {{offset}}',
    weak: 'Maybe · {{offset}}',
    readWith: 'Read with {{op}}',
    noReader: 'No reader yet',
  },
  strip: {
    noInput: 'no input',
    // An input node without a value: its body says why, the strip points there
    noValue: 'no value: see above',
    absent: 'no value: not in the document',
    noFile: 'no file',
    waiting: 'waiting for {{node}}',
    working: 'working…',
    cancelled: 'Cancelled',
    run: 'Run',
    atLeast: '≥ {{size}}',
    upstream: 'no value: {{node}} failed',
    empty: 'empty',
    cut: 'cut at {{size}}',
  },
  // A record's size chip and a Hex or Text view wired to a record
  record: {
    chip_one: '{{format}} · {{n}} item',
    chip_other: '{{format}} · {{n}} items',
    chipMatches_one: '{{n}} match',
    chipMatches_other: '{{n}} matches',
    chipHint: '{{text}} of text, {{total}} in all',
    // A record an op built about its input: no text was parsed
    chipHintBuilt:
      '{{total}} in all: the input it was built about, the values the op wrote, and the index',
    built_one: 'A tree an op built about its input: {{n}} item',
    built_other: 'A tree an op built about its input: {{n}} items',
    parsed_one: 'Parsed {{format}}: {{n}} item from {{size}} of text',
    parsed_other: 'Parsed {{format}}: {{n}} items from {{size}} of text',
    matches_one: '{{n}} match',
    matches_other: '{{n}} matches',
    why: 'A parsed tree isn’t text: see it in a Tree view, or write it out with Format JSON',
    tree: 'Tree view',
    treeHint: 'Add a Tree view wired from the same output',
    format: 'Format JSON',
    formatHint: 'Add Format JSON wired from the same output, for a Text view',
    // A record's preview and a Text view on a record: its JSON
    jsonSize: 'The record as JSON (what a Tree view shows): {{size}}',
    jsonSizeFacts: 'The record as JSON (what a Tree view shows): {{size}}. {{chip}}: {{hint}}',
    noJson: 'An {{format}} tree has no single JSON form: see it in a Tree view',
    // Parse XML: UTF-8 bytes whose declaration names another encoding
    declared: 'Declared {{name}}, read as UTF-8',
    declaredHint:
      'The XML declaration (or the HTML page’s <meta charset>) names another encoding, but the bytes are UTF-8 (text from Decode text keeps its old declaration), so they were read as UTF-8',
    // Parse HTML: the parse errors it repaired, as browsers do
    parseErrors_one: '{{n}} parse error',
    parseErrors_other: '{{n}} parse errors',
    parseErrorsTitle:
      'Repaired as browsers do: the page isn’t refused. Click one to mark its byte in a Hex view of the input',
    parseErrorAt: 'line {{line}}, column {{column}} (byte {{offset}})',
    parseErrorsMore: 'and {{n}} more',
    parseErrorSpec: 'The HTML Standard’s name for this parse error (13.2.2)',
    parseErrorOurs:
      'The standard says only “parse error” here (the tree construction’s): the name is BitsMixer’s',
  },
  // The status icon's popover (4.4): one line per state, with its actions
  status: {
    label: 'Status',
    running: '{{node}}: {{done}} of {{total}}',
    runningLeft: '{{node}}: {{done}} of {{total}}, about {{time}} left',
    runningUnknown: '{{node}}: working',
    cancel: 'Cancel',
    cancelHint: 'Click to cancel',
    inputError: '{{message}}',
    // The Check monitor: its node ran fine, some of its checks didn't pass
    checksFailed_one: '{{count}} check didn’t pass',
    checksFailed_other: '{{count}} checks didn’t pass',
    checksFailedHint: 'Click a check to select it',
    limitError: '{{message}}',
    cut: 'Stopped at {{size}}: {{limit}}',
    // Strings past Most matches: a note, the runs it gives
    truncatedRuns:
      'The first {{count}} runs: the input has more. Raise Most matches or Shortest for the rest',
    // A DES key that's weak: a note, the key is accepted as the standard does
    weakKey:
      'A weak DES key: encrypting twice gives the plaintext back (FIPS 74). Accepted, as the standard does',
    semiWeakKey:
      'A semi-weak DES key: its pair key decrypts what it encrypts (FIPS 74). Accepted, as the standard does',
    singleDesKey: 'These 3DES keys cancel: with K1 = K2 or K2 = K3 it is single DES, a 56-bit key',
    limits: {
      outputBudget: 'the output budget of this node',
      time: 'the time limit of this node',
      maxInput: 'the input limit of this node',
      other: 'a limit of this node',
    },
    desktopOnly: 'This needs the desktop app',
    spilling: '{{size}} of the engine’s data is on disk, so it reads more slowly',
    slower: 'Runs in WebAssembly here, at about {{factor}}× the desktop app’s speed',
    singleThreaded: 'This browser can’t run it on several threads, so it takes longer',
    noInput: 'Nothing is connected to {{port}}',
    bypassed: 'Bypassed: its input passes through unchanged',
    turnOn: 'Turn on',
    turnOff: 'Turn off',
    // A parameter's field holds a text its check refuses: what the output uses
    draft:
      '{{param}}: {{problem}}. Until it’s right, the output uses the last one that was: {{value}}',
    // An alphabet's problem names it already (“The custom alphabet has …”)
    draftNamed: '{{problem}}. Until it’s right, the output uses the {{name}} alphabet: {{value}}',
    draftAlphabet:
      '{{problem}}. Until it’s right, the output uses the last one that was: {{value}}',
    why: 'Why?',
    hideSpeedNotes: 'Don’t show speed notes on this sheet',
    whySlower:
      'The web app runs BitsMixer’s engine in WebAssembly, which can’t use the processor’s own instructions for this operation; the desktop app runs it natively.',
    whySingle:
      'Running on several threads needs a page the browser isolates from other sites (cross-origin isolation). This site doesn’t ask for it yet, so the engine runs on one thread.',
    seconds: '{{n}} s',
    minutes: '{{n}} min',
  },
  // The engine, when it can't run
  engineState: {
    load: 'The sheet could not be loaded into the engine. {{message}}',
    unavailable: 'BitsMixer’s engine isn’t in this build of the app, so nothing runs',
    offline: 'BitsMixer needs to be opened once while online before it works offline',
    failing: 'The engine stopped twice in a row. Results come back once it runs again',
    retry: 'Try again',
  },
  // A source's states (bitsmixer-sources.md 3.2): the popover's line and its actions
  sources: {
    label: 'Source',
    readyLinked: 'Linked: {{path}}, {{size}}',
    readyEmbedded: 'In the sheet: {{size}}',
    // Where the file lives
    location: {
      loadedAt: 'loaded {{time}}',
      linked: 'read where it is',
      browser: 'Picked in the browser: its folder isn’t known to the page',
      copyPath: 'Copy path',
      copied: 'Copied',
      showInFolder: 'Show in folder',
      // Show in folder on a path not approved for this sheet: the links' Allow, asked in place
      ask: 'Show {{folder}} in the file manager?',
      askNetwork:
        'Show {{folder}} in the file manager? It’s on another computer: opening it there sends your sign-in to it',
      failed: 'The folder didn’t open: {{message}}',
    },
    // An embedded source's file, read again: Update from the file, Link to this file
    origin: {
      read: 'This data came from {{path}}. Read it again?',
      readNetwork:
        'This data came from {{path}}, on another computer. Opening it there sends your sign-in to it. Read it?',
      readReal: 'The file points to {{real}}, somewhere else. Read it?',
      differs: 'The file changed since it was embedded: link to it and use its current data?',
      linkAnyway: 'Link and use it',
      cancel: 'Cancel',
      unchanged: 'The file hasn’t changed',
      noPath: 'The sheet doesn’t say where {{name}} was',
      tooLarge: '{{name}} is now too large for an Input: use a File node',
    },
    readyData: 'Typed in the sheet: {{size}}',
    changed: '{{name}} changed on disk ({{was}} → {{now}}). Reload to use it',
    changedAt: '{{name}} changed on disk at {{time}} ({{was}} → {{now}}). Reload to use it',
    changedRead: '{{name}} changed on disk while it was read. Reload to use it',
    missing: '{{name}} isn’t at {{tried}}',
    missingNowhere: '{{name}} isn’t where the sheet says',
    needsPermission: 'The browser needs your permission to read {{name}} again',
    needsPermissionHint: 'Choose “Allow on every visit” and it won’t ask again',
    awaiting: 'This sheet links to {{path}}. Read it?',
    awaitingNetwork:
      'This sheet links to {{path}}, on another computer. Opening it there sends your sign-in to it. Read it?',
    awaitingReal: 'This link points to {{real}}, somewhere else. Read it?',
    dontRead: 'Not read: you chose not to, for this session',
    // VS Code's Restricted Mode (VSCODE.md, "Trust"): no link is read until the folder is trusted
    restricted:
      'This window is in Restricted Mode: {{path}} is read once you trust this folder (Manage Workspace Trust)',
    unsupported: {
      pickAgain:
        'This browser can’t open {{name}} again after a reload. Pick the file again, or open the sheet in the desktop app',
      newer: 'This needs a newer BinEye',
      encoding:
        'This text is in {{encoding}}, an encoding this BinEye doesn’t have: a newer BinEye reads it',
      device: 'A device path is never read: {{path}}',
      globalroot: 'A device path is never read: {{path}}',
      stream: 'A file’s alternate stream is never read: {{path}}',
      system: 'A system path is never read: {{path}}',
      notRegular: 'Only a regular file is read: {{path}} isn’t one',
      notAbsolute: 'The link’s path isn’t one this computer can follow',
      otherPlatform: 'The link names a path on another kind of computer',
      noPath: 'The link has no path: pick the file again',
    },
    blocked: {
      virus: 'Windows’ antivirus blocked {{name}} (error 225)',
      locked: 'Another program has {{name}} locked',
      denied: '{{name}} can’t be read: access was refused',
      // VS Code reads network paths only from the hosts its setting lists (VSCODE.md, "Links")
      uncHost:
        'VS Code reads network paths only from hosts listed in its setting “security.allowedUNCHosts”: add the host there to read {{name}}',
    },
    entryMissing: 'This embedded input is missing from the file; an antivirus may have removed it',
    different: 'A different file than the one linked: it’s used now',
    raw: '{{text}}',
    actions: {
      reload: 'Reload',
      locate: 'Locate…',
      grant: 'Grant',
      allow: 'Allow',
      allowAll: 'Allow all links of this sheet',
      dontRead: 'Don’t read',
      embed: 'Embed in the sheet (adds {{size}})',
      linkInstead: 'Link to a file instead',
      saveDataAs: 'Save the data as a file…',
      removeLink: 'Remove the link',
      retry: 'Retry',
      pickAgain: 'Pick again…',
      update: 'Update from the file',
      pickUpdate: 'Pick {{name}} again…',
      linkOrigin: 'Link to this file',
    },
    review: 'This sheet links to {{count}} files. Review…',
    reviewOne: 'This sheet links to a file. Review…',
    reviewTitle: 'Links to read',
    permissionLine: '{{count}} linked files need your permission',
    attention: '{{count}} linked files need attention',
    attentionOne: 'A linked file needs attention',
    // Some of them embedded (an embedded file, an Input node's data)
    attentionInputs: '{{count}} inputs need attention',
    attentionInputOne: 'An input needs attention',
    restrictedLine: 'Restricted Mode: {{count}} linked files are read once you trust this folder',
    restrictedLineOne: 'Restricted Mode: a linked file is read once you trust this folder',
  },
  // The document (DOCUMENT.md): the toolbar, Open, Save, the working copy
  document: {
    fileType: 'BitsMixer sheets',
    untitled: 'Untitled',
    new: 'New sheet',
    open: 'Open…',
    save: 'Save',
    saveAs: 'Save as…',
    saving: 'Saving…',
    opening: 'Opening…',
    progress: 'Saving: {{done}} of {{total}}',
    saved: 'Saved',
    unsaved: 'Changes not saved to the file yet; they are kept by the app',
    savedInBrowser: 'Saved in the browser, not in the file',
    savedInBrowserHint:
      'Every change is kept in this browser. Save writes the sheet to a file you can keep or share.',
    recovered: 'The last save was cut short; the sheet is as it was before it',
    // the session's document is open in another BinEye window (or tab), so this one
    // starts a new sheet; another file of this document (the same id) keeps its unsaved changes
    lastInUse: 'The last document is open in another BinEye window',
    lastInUseTab: 'The last document is open in another BinEye tab',
    // Windows refused the document file itself, which any program may hold
    lastInUseOther: 'The last document is open in another BinEye window or another program',
    otherKept: 'Unsaved changes of another file of this document are kept',
    // The save's guard: a node names a value the document doesn't hold
    chain: {
      schema:
        "{{name}}'s definition can't be read ({{detail}}). It's kept as it is, and computes nothing.",
      newerVersion:
        "{{name}} was made by a newer BinEye. It's kept as it is, and computes nothing here.",
      file: "{{name}} contains a File node ({{node}}). It's kept as it is, and computes nothing.",
      inline:
        "{{name}} contains a constant ({{source}}) that isn't inline. It's kept as it is, and computes nothing.",
      constant:
        "{{name}} has a constant ({{label}}) of {{bytes}} bytes, past 64 KiB. It's kept as it is, and computes nothing.",
      constants:
        "{{name}} holds {{bytes}} bytes of constants, past 1 MiB. It's kept as it is, and computes nothing.",
      effect: "{{name}} uses an effect ({{op}}). It's kept as it is, and computes nothing.",
      missingSource:
        "{{name}}'s node {{node}} names a constant ({{source}}) its definition doesn't have.",
      missing:
        "{{name}} uses {{nested}} at a version this document doesn't have. It computes nothing.",
      nested: "{{name}} uses {{nested}}, whose definition can't be read. It computes nothing.",
      cycle: '{{name}} contains itself or a nested chain contains itself (through {{nested}}).',
      depth: '{{name}} is nested deeper than 16.',
      outside: 'Its definition was changed outside BinEye.',
    },
    lost: {
      node: { input: 'Input', file: 'File', 'input.list': 'List' },
      save: '{{node}} on sheet “{{sheet}}” has lost its value: not saved, so the last file stays as it was',
      saveMore:
        '{{node}} on sheet “{{sheet}}” and {{count}} more have lost their values: not saved, so the last file stays as it was',
      work: '{{node}} on sheet “{{sheet}}” has lost its value: changes aren’t kept until it has one, and the last file stays as it was',
      workMore:
        '{{node}} on sheet “{{sheet}}” and {{count}} more have lost their values: changes aren’t kept until they have one, and the last file stays as it was',
    },
    reading: 'Reading the file in: {{done}} of {{total}}',
    // VS Code (VSCODE.md): a restored backup whose file changed underneath
    backupLost:
      'The file changed since this backup was made, so its embedded inputs couldn’t come back: {{names}}',
    protocol: 'This editor doesn’t match the BinEye extension ({{detail}}). Reload the window.',
    // The desktop host's bindings against the page's ( HOST.md, "The page and the host")
    host: {
      older: 'This BinEye app is older than this page. Rebuild the app.',
      newer: 'This BinEye app is newer than this page. Rebuild the page.',
      off: 'Open and Save are off until they match; the sheet itself works.',
      dismiss: 'Dismiss',
    },
    // An error that reached the toolbar, in words (its own text goes to the log)
    failed: {
      'engine-gone': 'The engine stopped while it worked on the sheet. Try again.',
      cancelled: 'That was cancelled.',
      stale: 'The sheet changed while that ran. Try again.',
      'op-error': 'A node failed while the sheet was written.',
      refused: 'BinEye refused that.',
      'bad-command':
        'This page and BinEye don’t understand each other. Rebuild the app or the page.',
      unavailable: 'This BinEye can’t do that here.',
      transport: 'The connection to the engine failed. Try again.',
      'not-approved': 'BinEye can only use a file you chose. Choose it again.',
      'not-found': 'The file isn’t there any more.',
      'open-failed': 'The file couldn’t be opened. Another program may be using it.',
      // refused because another BinEye window (or tab) has it open for writing
      inUse: 'This document is open in another BinEye window',
      inUseTab: 'This document is open in another BinEye tab',
      // Windows refused the document file itself, which any program may hold
      inUseOther: 'This document is open in another BinEye window or another program',
      failed: 'The file couldn’t be written.',
      notAllowed: 'The browser didn’t allow that. Try again.',
      quota: 'The browser has no room left for this sheet.',
      other: 'That didn’t work. The details are in the log.',
    },
    discardTitle: 'Unsaved changes',
    discard: 'Discard the changes to {{name}}?',
    // The session's file didn't reopen at start
    reopen: {
      title: 'BinEye couldn’t reopen {{name}}',
      missing: 'The file isn’t at {{path}} any more.',
      locked: 'Another program is using {{path}}.',
      denied: 'BinEye isn’t allowed to read {{path}}.',
      otherDocument: '{{picked}} holds another sheet. {{path}} is still the one to find.',
      other: '{{path}} can’t be read: {{detail}}',
      edits: 'Your unsaved edits are kept.',
      retry: 'Retry',
      locate: 'Locate…',
      openEdits: 'Open the unsaved edits',
      newSheet: 'New sheet',
      noEdits: 'The unsaved edits are gone',
    },
    errors: {
      invalidJson: 'This sheet’s manifest isn’t JSON',
      tooDeep: 'This sheet’s manifest is nested too deep to read',
      invalidStructure: 'This isn’t a BitsMixer sheet',
      newerVersion:
        'This sheet was made with a newer version of BinEye (format {{version}}): update BinEye to open it',
      invalidValue: 'This sheet can’t be read: {{where}} is damaged',
    },
    // The container's refusals (DOCUMENT.md, "Errors")
    container: {
      notContainer: 'This isn’t a BitsMixer sheet (not a ZIP file)',
      notBitsMixer: 'This ZIP file isn’t a BitsMixer sheet',
      noDirectory: 'This sheet is damaged: its directory is missing',
      badDirectory: 'This sheet is damaged: its directory can’t be read',
      directoryTooLarge: 'This sheet’s directory is larger than BinEye reads',
      tooManyEntries: 'This sheet has more entries than BinEye reads',
      badName: 'This sheet has an entry with a name BinEye refuses',
      duplicateName: 'This sheet has two entries of the same name',
      entryOutside: 'This sheet has an entry outside the file',
      entriesOverlap: 'This sheet has entries that overlap',
      badZip64: 'This sheet’s ZIP64 records are damaged',
      badEntry: 'This sheet has a damaged entry',
      manifestMissing: 'This sheet has no manifest',
      manifestTooLarge: 'This sheet’s manifest is larger than BinEye reads',
      manifestTooDeep: 'This sheet’s manifest is nested too deep to read',
      manifestDamaged: 'This sheet’s manifest is damaged (its checksum fails)',
      manifestUnreadable: 'This sheet’s manifest is compressed, which BinEye doesn’t read',
      readOnly: 'This file can’t be written: save it elsewhere',
      ioError: 'Reading or writing the file failed',
      other: 'This sheet can’t be opened ({{code}})',
    },
  },
  sheet: {
    emptyPicker: 'Start with an input or an operation from the list',
    emptyDrop: 'or drop a file here',
    dropHere: 'Drop to add the file',
    resetZoom: 'Reset Zoom',
    centerFit: 'Center & Fit',
    // The canvas's setting: bytes into a text port gets a Decode text chip
    insertConverters: 'Converters',
    insertConvertersHint:
      'Insert converters on wires: a wire from bytes into a port that takes text gets a Decode text chip (UTF-8). Off, the wire is refused, and Decode text goes between them by hand',
    // The drop-to-add popover: a wire let go on empty canvas, and what can go there
    dropAdd: {
      carrying: 'The wire carries {{type}}',
      wanted: 'The port wants {{type}}',
      into: 'into {{port}}',
      from: 'from {{port}}',
    },
    // A wire's converter chip
    converter: {
      title: '{{op}} on this wire',
      decodeHint: 'Decode text: the bytes read as {{encoding}}. Click to choose the encoding',
      encodeHint: 'Encode text: the text written as {{encoding}}. Click to choose the encoding',
      utf8Hint: 'The text’s UTF-8 bytes, as they are. Click to choose another encoding',
      turnIntoNode: 'Turn into a node',
      turnHint:
        'An ordinary {{op}} node with these settings, wired between the two ends, so its value can be wired elsewhere too',
      upstream: '{{op}} on the wire',
    },
    // A dragged wire over a port it can't go into: why, and what fits
    drop: {
      parseJson:
        '{{target}} takes parsed data: drop here to add a parser between them (Parse JSON, or Parse YAML or Parse TOML when the data is one)',
      tree: '{{target}} takes parsed data (a parser’s output, such as Parse JSON’s); this wire carries {{carries}}',
      types: 'This takes {{takes}}; this wire carries {{carries}}',
      // a record refused on a parameter that says what to wire instead
      instead: '{{why}}. {{instead}}',
      decode:
        'This takes text; this wire carries bytes. Put Decode text between them to choose the encoding',
      toNumber:
        'This takes a number; this wire carries text. Drop here to put Text to number between them, with its decimal mark and group separator',
      listOfLists:
        '{{op}} gives a list for each item, so it can’t take a list: lists of lists come later',
      listOfRecords:
        '{{op}} gives a record for each item, and a list of records doesn’t exist yet: parsers don’t take lists',
      listOfRecordsChain:
        '{{op}} gives a record for each item, so it can’t take a list: lists of records come later',
      loop: 'This wire would make a loop: this node already feeds the wire’s start',
      // one value on a list port that takes one per item
      perItemBool:
        '{{target}} needs one true or false per item, and this wire carries one: wire a test run on the same list (Contains text, Matches regex, Is number, Compare)',
      perItem: '{{target}} takes a list, one value per item, and this wire carries one value',
      or: '{{a}} or {{b}}',
    },
    // A type as a wire carries it, in a sentence
    carries: {
      bytes: 'bytes',
      text: 'text',
      number: 'a number',
      bool: 'a true or false value',
      record: 'a record',
      list: 'a list',
      'list<bytes>': 'a list of bytes values',
      'list<text>': 'a list of texts',
      'list<number>': 'a list of numbers',
      'list<bool>': 'a list of bools',
      image: 'an image',
      any: 'any value',
    },
  },
  // A chain's definition opened and edited (bitsmixer-chains.md 1.6, 5.3)
  chainEdit: {
    duplicate: 'Duplicate chain',
    noPorts: 'No inputs or outputs yet',
    // The breadcrumb's stepper, on a definition opened from an instance run per item or repeating
    step: {
      item: 'item {{at}}',
      itemOf: 'item {{at}} of {{of}}',
      itemPrevious: 'Previous item',
      itemNext: 'Next item',
      itemHint: 'The chain runs once per item of its list: the nodes here show this item’s values',
      pass: 'pass {{at}}',
      passOf: 'pass {{at}} of {{of}}',
      passPrevious: 'Previous pass',
      passNext: 'Next pass',
      passHint: 'The chain repeats: the nodes here show this pass’s values',
    },
    open: 'Open',
    openAlone: 'Open on its own',
    openAloneDetail: 'With its test values',
    openAt: 'Open at that node',
    breadcrumb: 'Where this is',
    backTo: 'Back to {{name}}',
    useCopy: 'Use a copy here',
    // Inside a built-in chain: a copy of an inner chain would change the built-in one
    copyOuterFirst: 'Copy the outer chain first',
    builtInLabel: 'Built in',
    renameReadOnlyShort: 'Read only',
    renameReadOnly:
      'The current chain definition is read only. Open the nested chain on its own to rename it.',
    builtIn: 'Built in: read-only',
    used_one: 'Used {{count}} time in this document: edits change every use',
    used_other: 'Used {{count}} times in this document: edits change every use',
    alone: 'On its own: test values',
    aloneHint:
      'Each Chain input gives its test value, or its default when it has none; one with neither gives nothing. A Check here checks these values: it’s the chain’s own test',
    newChain: 'New chain',
    newChainHint:
      'An empty chain with one Chain input and one Chain output, opened on its own. It’s kept in the document once a sheet uses it',
    // A port removed: the instances' wires on it went
    wiresDropped_one: '{{wires}}: its wire went with the port',
    wiresDropped_other: '{{wires}}: their wires went with the port',
    on: 'on {{place}}',
    port: {
      input: 'Chain input',
      output: 'Chain output',
      inputDescription: 'One input port of the chain: what an instance’s wire brings in',
      outputDescription: 'One output port of the chain: what an instance gives',
      inputHover: 'The chain’s input: {{type}}',
      outputHover: 'The chain’s output: {{type}}',
      gives: 'The chain gives {{type}} here',
      typeHint: 'What the port carries. The first wire made to the node sets it',
      values: 'Default and test value',
      default: 'Default',
      test: 'Test value',
      testSummary: 'Test',
      set: 'Set',
      clear: 'No {{field}}',
      false: 'false',
      true: 'true',
      rename: 'Rename',
      notText: 'This isn’t UTF-8 text: a text port takes text',
      notFit: 'This doesn’t fit the port: it takes {{type}}',
    },
    // An edit the definition can't take: said in the breadcrumb's bar, nothing changed
    refused: {
      file: 'A File node can’t go in a chain: its file is this document’s. Use an Input, or wire the data in through a Chain input',
      effect:
        '{{op}} can’t go in a chain: a chain only computes. Put it after the chain, on the sheet',
      cycle: '{{name}} can’t go inside itself (through {{nested}})',
      depth: 'Chains nest at most 16 deep',
      constant:
        'A constant in a chain holds at most 64 KiB ({{label}} would hold {{bytes}} bytes): wire larger data in through a Chain input',
      constants:
        'A chain’s constants hold at most 1 MiB together ({{bytes}} bytes): wire larger data in through a Chain input',
      inline:
        'A loaded file can’t go in a chain: type the data in (up to 64 KiB), or wire it in through a Chain input',
      missing: '{{name}} uses a chain at a version this document doesn’t have',
      schema: 'The chain can’t take this: {{detail}}',
      builtIn: '{{name}} is built in: it can’t change here. Use a copy to change it',
      promotedWired:
        '{{param}} is shown on the chain: stop showing it first, or wire the chain’s {{param}}',
    },
  },
  // Collapse and Expand (bitsmixer-chains.md 1.6)
  collapse: {
    omittedOutputs: 'Outputs left inside the chain: {{ports}}',
    selection: 'Collapse selection into a chain',
    all: 'Collapse all into a chain',
    saveAsChain: 'Save as a chain in the library…',
    expand: 'Expand',
    expandHint: 'The chain’s nodes in its place, its values unchanged',
    name: 'Chain {{n}}',
    rename: 'Rename',
    // Refused, nothing changed: said in the toolbar's message (and the bar inside a definition)
    refused: {
      nothing:
        'Select an op, an input or a chain to collapse: File nodes, monitors and reroutes alone make no chain',
      comesBack:
        'A wire leaves the selection at {{left}} and comes back through {{back}}: select {{back}} too, or leave {{left}} out',
      promoted:
        '{{node}}’s {{param}} is shown on this chain: stop showing it on the chain first, or leave {{node}} out',
      type: 'The wire from {{node}} carries no type a chain’s port takes',
      boolDefault:
        '{{port}} has a bool default and no wire, and no node holds a bool: wire it first, then expand',
      notInstance: 'Only a chain’s instance expands',
      unknownConverter:
        'The wire into {{to}} has a converter this BinEye can’t run, and the chain can’t be expanded without changing it: expand it in the BinEye that made it',
    },
  },
  // Promoted parameters (bitsmixer-chains.md 1.2): an inner parameter row's menu
  promote: {
    show: 'Show on the chain',
    use: 'Use {{name}} of the chain',
    stop: 'Stop showing on the chain',
    shown: 'Shown on the chain as {{name}}',
    // Opened from an instance: the row shows the instance's value, read-only here
    setOnChain:
      'Set on the chain as {{name}}: this is the instance’s value. Change it on the instance',
    wiredOnChain: 'Wired on the chain',
    wiredInside: 'Wired here: a shown parameter takes the instance’s value, so unwire it first',
    readOnly: 'Built in: read-only',
  },
  // The chain's properties (bitsmixer-chains.md 1.5, 5.3): the breadcrumb's last part's menu
  properties: {
    open: 'Properties…',
    more: 'The chain’s menu',
    title: 'The chain’s properties',
    card: 'Card',
    name: 'Name',
    nameNeeded: 'A chain needs a name',
    nameLong: 'At most 64 characters',
    description: 'Description',
    descriptionHint: 'One line, for the op list and the hover',
    detail: 'More',
    detailHint: 'An optional longer text, the hover’s second paragraph',
    keywords: 'Keywords',
    keywordsHint: 'Extra search words, separated by commas',
    category: 'Category',
    noCategory: 'None',
    colour: 'Colour',
    colourCategory: 'The category’s',
    colourChains: 'The chains’ own',
    colourN: 'Colour {{n}}',
    order: 'Interface order',
    orderHint: 'Drag to reorder: the instance’s rows follow this order',
    inputs: 'Inputs',
    outputs: 'Outputs',
    params: 'Parameters',
    none: 'None',
    pair: 'Bypass and repeat',
    pairLabel: 'Pair',
    pairHint:
      'Which input passes to which output when the chain is bypassed, and which output a repeat feeds back',
    pairNone: 'No pair',
    pairInferred: 'Inferred: {{from}} → {{to}}',
    pairNewVersion: 'A new version: the pair is part of what the chain computes',
    readOnly: 'Built in: read-only',
    done: 'Done',
    drag: 'Drag to reorder',
  },
  // The sheet tabs
  sheets: {
    closeTitle: 'Close the sheet',
    close_other: 'Close {{name}}? Its {{count}} nodes go with it.',
    close_one: 'Close {{name}}? Its node goes with it.',
    closeConfirm: 'Close',
  },
  // The chain library's files (bitsmixer-chains.md 2.6): why one can't be used. A file that
  // can't be read is listed with these words and never written over
  library: {
    file: {
      json: "This chain's library file isn't JSON ({{detail}}). It's kept as it is.",
      tool: "This file in the chain library isn't a BitsMixer chain. It's kept as it is.",
      newerVersion:
        "This chain was saved by a newer BinEye (library file version {{version}}). It's kept as it is.",
      schema: "This chain's library file can't be read ({{detail}}). It's kept as it is.",
      revision: "This chain's library file has no valid revision. It's kept as it is.",
      id: "This chain's library file holds another chain ({{id}}). It's kept as it is.",
      builtIn:
        "This library file holds a built-in chain ({{id}}), which the library doesn't keep. It's kept as it is.",
    },
    // Where a chain comes from (bitsmixer-chains.md 1.7): the chain mark's hover
    origin: {
      builtIn: 'Built in',
      library: 'In the library',
      document: 'In this document only',
    },
    // An instance against its source (5.2): status icon lines
    readFailed: 'The chain library couldn’t be read. {{reason}}',
    // Why it couldn't be read, by the error's code
    readErrors: {
      NotAllowedError: 'The browser didn’t allow it.',
      SecurityError: 'The browser keeps no storage for this page.',
      QuotaExceededError: 'The browser has no room left for it.',
      TypeMismatchError: 'A file has the name of its folder.',
      'not-approved': 'BinEye isn’t allowed to use its folder.',
      'not-found': 'Its folder isn’t there.',
      'open-failed': 'Its folder couldn’t be opened. Another program may be using it.',
      unavailable: 'This BinEye has no chain library here.',
      transport: 'The connection to BinEye failed. Try again.',
      other: 'The details are in the log.',
    },
    // A case, in one vocabulary (chain-row.tsx `caseText`): an instance's mark against its source,
    // the picker's lines, and what Add to library and an import would do with a chain
    case: {
      newer: {
        library: 'A newer version is in the library',
        builtIn: 'A newer version is in BinEye',
      },
      changed: {
        library: 'Changed here since the library’s version',
        builtIn: 'Changed here since BinEye’s version',
      },
      both: {
        library: 'Changed here and in the library',
        builtIn: 'Changed here and in BinEye',
      },
      kept: 'Changed here, kept as it is',
      notInLibrary: 'Not in the library: this document’s own chain',
      madeByNewer: 'Made by a newer BinEye: the document’s own copy is used',
      notShipped: 'Built in to another BinEye: the document’s own copy is used',
      unreadable: 'The library’s copy can’t be read',
      unreadableWhy: 'The library’s copy can’t be read, so it isn’t compared: {{reason}}',
      add: 'New in the library',
      replace: 'Replaces the library’s older version',
      same: 'The library has this version',
    },
    action: {
      reviewUpdate: 'Review update…',
      review: 'Review…',
      push: 'Push to library',
      keep: 'Keep it here',
      revert: { library: 'Revert to the library’s', builtIn: 'Revert to BinEye’s' },
      add: 'Add to library',
      useCopy: 'Use a copy here',
    },
    // The update dialog (5.2): this document's version against the source's
    update: {
      title: 'Update {{name}}',
      titleRevert: {
        library: 'Revert {{name}} to the library’s',
        builtIn: 'Revert {{name}} to BinEye’s',
      },
      here: 'This document',
      source: { library: 'The library', builtIn: 'BinEye' },
      noLine: '—',
      listSeparator: ', ',
      port: '{{name}} · {{type}}',
      sections: {
        ports: 'Ports',
        wires: 'Wires that would drop',
        params: 'Parameters',
        inside: 'Inside',
        chains: 'Chains inside',
        checks: 'Checks',
      },
      paramDefault: '{{name}} = {{value}}',
      valueGoes: '{{value}} set here on {{node}}, {{place}}, goes',
      inside: {
        changed_one: '{{count}} node changed',
        changed_other: '{{count}} nodes changed',
        added: '{{count}} added',
        removed: '{{count}} removed',
      },
      fields: { default: 'Default', test: 'Test' },
      setting: '{{name}} ({{field}}) = {{value}}',
      targets: '{{name}} targets {{targets}}',
      interfaceChanged: 'Port bindings changed',
      constantsChanged: 'Constants changed',
      outputWire: '{{name}} receives {{from}}',
      end: '{{node}} · {{port}}',
      pairChanged: 'Bypass and repeat changed',
      bothNote:
        'Each side changed since they parted: the two are compared with each other, as their last shared version isn’t kept',
      checksRunning: 'Running the checks…',
      checksFailedToRun: 'The checks couldn’t run: {{error}}',
      one: 'Update this node',
      oneDrop_one: 'Update and drop {{count}} wire',
      oneDrop_other: 'Update and drop {{count}} wires',
      all: 'Update all {{uses}} uses',
      allDrop_one: 'Update all {{uses}} uses and drop {{count}} wire',
      allDrop_other: 'Update all {{uses}} uses and drop {{count}} wires',
      revertOne: 'Revert this node',
      revertOneDrop_one: 'Revert and drop {{count}} wire',
      revertOneDrop_other: 'Revert and drop {{count}} wires',
      revertAll: 'Revert all {{uses}} uses',
      revertAllDrop_one: 'Revert all {{uses}} uses and drop {{count}} wire',
      revertAllDrop_other: 'Revert all {{uses}} uses and drop {{count}} wires',
      cancel: 'Cancel',
      done_one: '{{name}} took the source’s version on {{count}} node',
      done_other: '{{name}} took the source’s version on {{count}} nodes',
    },
    // Add to library and Push to library (2.4)
    add: {
      title: 'Add {{name}} to the library',
      intro: 'It uses other chains of yours: each goes into the library as its own entry.',
      replace: 'Replace the library’s',
      keepBoth: 'Keep both',
      keepBothHint: 'The copy gets a new id and the first free numbered name.',
      confirm: 'Add',
      cancel: 'Cancel',
      bothTitle: '{{name}} changed here and in the library',
      both: 'The library’s version and this one each changed since they parted. Replace the library’s with this one, or keep both (this one as “{{copy}}”)?',
      copySuffix: ' ({{number}})',
      holderWillUseCopy: '{{name}} will use the copy',
      chooseVersionLabel: 'Choose a version of {{name}}',
      chooseVersion: 'Changed separately here: choose which goes to the library',
      // What the add does in a case where it writes nothing, after the case's words
      result: {
        newerInLibrary: 'it stays',
        unreadable: 'it stays as it is',
        same: 'nothing to write',
      },
      caseResult: '{{case}}: {{result}}',
      checksUnavailable: 'The checks couldn’t run. Add it anyway?',
      checkLine: '{{name}}: {{line}}',
      holderRefused: '{{name}} wasn’t written because its definition couldn’t take the copy.',
      writeCancelled: '{{name}} wasn’t written because the write was cancelled.',
      usedSource: '{{name}} wasn’t written. The instance took the library’s version.',
      keptSource: '{{name}} wasn’t written. The library kept its version.',
      added: '{{name}} is in the library.',
      same: '{{name}}: the library has this version already',
      nothing: '{{name}}: nothing was ticked to import',
      newer: '{{name}}: the library’s version is newer, nothing to add',
      presentation: '{{name}}: the library’s names, layout and card are this document’s now',
      checksTitle: 'Checks fail on {{name}}',
      checks_one: '{{count}} check fails on this version: add it anyway?',
      checks_other: '{{count}} checks fail on this version: add it anyway?',
      checksMixed: '{{failed}}, and {{unchecked}}. Add it anyway?',
      failedCount_one: '{{count}} check fails',
      failedCount_other: '{{count}} checks fail',
      uncheckedCount_one: '{{count}} couldn’t run',
      uncheckedCount_other: '{{count}} couldn’t run',
      addAnyway: 'Add anyway',
      conflictTitle: '‘{{name}}’ changed in another window',
      conflict:
        'The library’s copy changed after this window read it. Use that one here, keep both, or replace it with this one?',
      conflictGone:
        'The library’s copy was removed after this window read it. Add this one again, or cancel?',
      useThat: 'Use that one',
      replaceIt: 'Replace it with this one',
      addAgain: 'Add it again',
      unreadable: '{{name}} wasn’t written: {{reason}}',
      invalid: '{{name}} can’t go into the library: {{reason}}',
      libraryUnreadable: 'Nothing was added: the chain library couldn’t be read. {{reason}}',
      changedMeanwhile:
        'Nothing was added: this document’s chains changed while the checks ran. Add it again.',
      checksRunning: 'Running the checks…',
      checksFailed: 'Nothing was added: the checks couldn’t run. {{reason}}',
      versionLabel: '{{name}} · {{hash}}',
    },
    kept: '{{name}} is kept here as it is: no mark until its source changes',
    // Import (2.7): a file's chains in Add to library's list, each ticked or not
    importing: {
      title: 'Import chains from {{name}}',
      intro: 'Tick the chains to add to the library. A chain that uses others takes them with it.',
      confirm: 'Import',
      goesWith: 'Goes with a chain that uses it',
    },
    // Export and import as documents (2.7)
    files: {
      sheetName: 'Chains',
      exportName: 'Chains',
      exported_one: '{{name}} was exported',
      exported_other: '{{count}} chains were exported',
      exportedTo_one: '{{name}} was exported to {{path}}',
      exportedTo_other: '{{count}} chains were exported to {{path}}',
      exportFailed: 'The export wasn’t written: {{reason}}',
      importTitle: 'Import chains',
      importFailed: 'Nothing was imported: {{reason}}',
      importNone: '{{name}} holds no chains of yours to import',
      // a chain of a newer definition format, or one damaged: this BinEye can't import it
      cantRead_one:
        '{{count}} chain in this file can’t be read by this BinEye, so it isn’t imported: {{chains}}',
      cantRead_other:
        '{{count}} chains in this file can’t be read by this BinEye, so they aren’t imported: {{chains}}',
      cantReadOne: '{{name}} ({{why}})',
      // Why a chain of the file can't be read, short, for the import's line
      cantReadWhy: {
        schema: 'its definition can’t be read: {{detail}}',
        newerVersion: 'made by a newer BinEye',
        file: 'it holds a File node',
        inline: 'a constant that isn’t inline',
        constant: 'a constant past {{constantMax}}',
        constants: 'constants past {{constantsMax}}',
        effect: 'it uses an effect: {{op}}',
        missingSource: 'a node names a constant it doesn’t have',
        missing: 'it uses {{nested}} at a version the file doesn’t have',
        nested: 'it uses {{nested}}, which can’t be read',
        cycle: 'it contains itself',
        depth: 'nested deeper than {{depth}}',
        outside: 'changed outside BinEye',
      },
    },
    // The library's place (5.5)
    place: {
      title: 'Chain library',
      search: 'Search the library',
      import: 'Import…',
      exportTicked_zero: 'Export ticked…',
      exportTicked_one: 'Export {{count}} ticked…',
      exportTicked_other: 'Export {{count}} ticked…',
      empty:
        'The library has no chains yet. Add to library on a chain, or Import…, puts some here.',
      edit: 'Edit',
      rename: 'Rename and card…',
      runChecks: 'Run checks',
      renameEditing: 'Finish editing the card first',
      renameEditingShort: 'Card is being edited',
      remove: 'Remove',
      save: 'Save',
      cancel: 'Cancel',
      cardWritten: '{{name}}: the library’s card is changed',
      cardChangedTitle: '{{name}}’s card changed in another window',
      cardChangedQuestion:
        'Another window changed this chain’s card after you began editing it. Use that one, or replace it with yours?',
      cardKept: '{{name}}: the card from the other window stays',
      cardGone: '{{name}} was removed from the library in another window: the card wasn’t written',
      cardFailed: '{{name}}’s card wasn’t written: {{reason}}',
      discardTitle: 'Discard the changes to {{name}}’s card?',
      discardQuestion: 'The card’s changes aren’t saved. Discard them, or keep editing?',
      discard: 'Discard',
      keepEditing: 'Keep editing',
      olderInner: 'Uses an older version of {{name}}',
      updateInner: 'Update it to the library’s',
      updated: '{{name}} uses the library’s {{inner}} now',
      updateTitle: 'Update {{inner}} inside {{name}}',
      updateHere: 'In {{name}}',
      updateDrop_one: 'Update and drop {{count}} wire',
      updateDrop_other: 'Update and drop {{count}} wires',
      updateApply: 'Update it',
      updateNothing: '{{name}} doesn’t use {{inner}} any more: nothing was written',
      updateFailed: '{{name}} wasn’t updated: {{reason}}',
      updateGone: '{{name}} was removed from the library in another window: nothing was written',
      updateDone: '{{name}} doesn’t use an older {{inner}} any more: nothing was written',
      updateChangedTitle: '{{name}} changed in another window',
      updateChangedQuestion:
        'It now uses another older version of {{inner}}. Update that one to the library’s?',
      whereUsed: 'Where it’s used',
      inDocument: 'In this document',
      inLibrary: 'In the library’s chains',
      noUses: 'Nowhere',
      removeTitle: 'Remove {{name}} from the library',
      removeQuestion: 'Documents that use it keep their copies. It stays in Removed for 30 days.',
      removed: '{{name}} is in Removed for 30 days',
      removeChanged: '{{name}} changed in another window: look at it again before removing it',
      removeFailed: '{{name}} wasn’t removed: {{reason}}',
      removedTitle: 'Removed',
      removedNone: 'Nothing was removed in the last 30 days',
      removedWhen: 'Removed {{when}} · deleted after {{gone}}',
      restore: 'Restore',
      restored: '{{name}} is back in the library',
      restoreExists: '{{name}} wasn’t restored: the library has a chain of its id',
      restoreMissing: '{{name}} wasn’t restored: its file is gone',
      restoreFailed: '{{name}} wasn’t restored: {{reason}}',
      webLine:
        'Kept in this browser. Clearing this site’s data deletes it: export it to keep a copy.',
    },
    checks: {
      none: 'No checks',
      sendTimeout: 'The engine didn’t load the checks in time.',
      passed: '{{passed}} of {{total}} checks passed',
      failed: '{{check}}: {{line}} fails',
      notChecked: '{{check}}: {{line}} can’t be checked',
    },
  },
};
