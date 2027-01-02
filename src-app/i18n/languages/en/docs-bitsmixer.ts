/**
 * What the documentation says of BitsMixer's nodes besides what the app itself shows
 * (@shared/i18n/languages/en/tools/bitsmixer.ts has their names, their descriptions and their controls' names). Only the
 * documentation's build reads it (src-app/features/tools/bitsmixer/features/docs/), so the app
 * doesn't carry it.
 */
import type { CONTROLS, ControlPlace } from '@/bitsmixer/features/docs/controls';
import type { ExampleId } from '@/bitsmixer/features/docs/examples';
import type { EntryKind, NodeEntry } from '@shared/tools/bitsmixer/node-entries';

interface PortText {
  id: string;
  name: string;
  /** What it carries, when it isn't a port the node always has */
  type?: string;
  text: string;
}

interface NodeText<Kind extends EntryKind> {
  /** What it's for, after the app's own description, a paragraph each */
  about: string[];
  inputs: PortText[];
  outputs: PortText[];
  controls: Record<keyof (typeof CONTROLS)[Kind], string>;
  limits: string[];
  captions: Record<ExampleId<Kind>, string>;
}

export interface BitsmixerDocsTexts {
  nodes: { title: string; line: string; body: string[] };
  /** Each of the picker's groups in one line */
  groups: Record<NodeEntry['group'], string>;
  /** The heading over a node's controls, and where each one is */
  controls: string;
  places: Record<ControlPlace, string>;
  /** The chain that the two chain ports' example shows */
  chain: string;
  kinds: { [Kind in EntryKind]: NodeText<Kind> };
}

const SAVE = 'Writes the value wired in to a file you choose.';
const SAVE_ITEM = 'Writes the value wired in to a file you choose: of a list, the item shown.';
const WINDOW =
  'Shows this view in the monitor sidebar’s own window, where the browser or the system allows one.';
const FOLLOWS = 'Any value. A list shows one item at a time, with buttons to step through them.';

const texts: BitsmixerDocsTexts = {
  nodes: {
    title: 'Nodes',
    line: 'The nodes that aren’t operations: where values come from, what bends a wire, what shows and checks a value, and the Tree that builds a record.',
    body: [
      'Add a node from the picker, the list beside the sheet, or drop a wire on an empty place to choose what it goes to. A node’s menu opens with the button at the start of its header, or with a right-click on the header. It ends with Copy ID and Documentation, after Rename… for a node that can have a name. What the node itself offers is above them. A Reroute has no header: right-click its dot.',
    ],
  },
  groups: {
    inputs:
      'Where values come from: a file, bytes or text you type, a number, a list, and a chain’s own ports.',
    requests: 'What goes out for a value, when you press Send.',
    wiring: 'What bends a wire and splits it.',
    monitors: 'What shows a value, compares it, checks it, reports it or writes it to a file.',
    record: 'Put a record together from names and values.',
  },
  controls: 'On the node',
  places: {
    node: 'in the node',
    bar: 'on its bar',
    options: 'on its bar, under ⋯',
    menu: 'in its menu',
    sidebar: 'in the sidebar',
  },
  chain: 'Bytes to hex',
  kinds: {
    file: {
      about: [
        'Choose a file with the button, or drop one on the sheet. A linked file is read where it is, in the parts the nodes ask for, so a file of several gigabytes opens at once. When a linked file changes on disk, the node says so and offers to reload it.',
        'The size up to which a file goes into the sheet is the setting “Embed added files up to”. Click the file’s name to see where it is, and to embed a linked file or, in the desktop app and VS Code, link an embedded one. Some browsers can’t read a linked file again after a reload: choose it once more then.',
      ],
      inputs: [],
      outputs: [{ id: 'out', name: 'Bytes', text: 'The file’s bytes.' }],
      controls: {
        choose: 'Opens the system’s file dialog. It’s there until the node has a file.',
        replace: 'Puts another file in the place of this one. The wires stay.',
      },
      limits: [
        'A file can be embedded up to 4 GiB. BinEye asks first when it’s larger than 256 MiB, as every save and copy of the document carries it.',
        'A chain can’t hold a File: its file belongs to the document. Wire the data in through a Chain input.',
      ],
      captions: {},
    },
    input: {
      about: [
        'Type hex digits or text straight into the field. The same bytes show in both modes, so you can type a text and then change one of its bytes. The node gives out bytes: put Decode text after it, or let the wire convert, where a text is needed.',
      ],
      inputs: [],
      outputs: [{ id: 'out', name: 'Bytes', text: 'The bytes typed in.' }],
      controls: {
        hex: 'Edits the value as hex digits, with its characters beside them.',
        text: 'Edits the value as text in the chosen encoding.',
        encoding: 'How the text’s characters become bytes. It shows in Text.',
        lineEnds:
          'What the Enter key and a paste’s line ends write: LF, CRLF or CR. It shows in Text once the value has a line end. Its menu also converts the line ends that are there.',
        load: 'Copies a small file’s bytes into the node.',
        clear: 'Empties the value.',
        copy: 'Copies the value: hex digits in Hex, the text in Text.',
      },
      limits: [
        'A file loads up to 16 MiB, or up to the setting “Embed added files up to” when that is larger. Use a File for a larger one.',
        'Text edits values up to 1 MiB. A larger one is edited in Hex.',
        'Up to 1 MiB can be copied. For more, wire a Hex view or a Text view.',
      ],
      captions: { text: 'Six characters typed as `Text` are six bytes: B is 42 in hex, i is 69.' },
    },
    'input.number': {
      about: [
        'An integer keeps every digit, up to 1024 bits. Type it in decimal, or with a prefix: 0x for hex, 0b for binary, 0o for octal. The button in the field changes how the number is shown, 10 or 16, and never its value.',
      ],
      inputs: [],
      outputs: [{ id: 'out', name: 'Number', text: 'The number, with its width and sign.' }],
      controls: {
        kind: 'Integer, or Float for a 64-bit float. A float that becomes an integer loses its fraction.',
        width:
          'Auto width takes the bits the value needs. A chosen width, 8 to 1024 bits, shows the sign and each bit to switch.',
      },
      limits: ['An integer has at most 1024 bits. A float is always 64 bits.'],
      captions: {
        add: '255 fits in 8 bits. With Auto width the sum takes the bits it needs, so it doesn’t wrap to 0.',
      },
    },
    'input.list': {
      about: [
        'A list wired into an operation that takes one value runs it once for each item. Reduce, Sort, Join and the other list operations take the list whole.',
        'A line that can’t be read as the chosen type is underlined, and the node says which line it is and why.',
      ],
      inputs: [],
      outputs: [{ id: 'out', name: 'List', text: 'The items in the order of their lines.' }],
      controls: {
        items: 'What each line is: a text, a number, true or false, or bytes in hex.',
        mark: 'The decimal mark of the numbers typed. It shows for Numbers.',
        group: 'A character allowed between a number’s digits. It shows for Numbers.',
        as: 'Whether the numbers are integers, floats, or what each line looks like. It shows for Numbers.',
      },
      limits: [
        'A line break always ends an item. For a text with line breaks in it, type it in an Input and use Split.',
      ],
      captions: { sum: 'Three numbers, one a line, added by Reduce.' },
    },
    secret: {
      about: [
        'For a password, a key or a token that a document needs. The document has the secret’s name and how it’s read. The value you type is there until you close the document, and is saved in it only when you ask, encrypted with a password.',
        'It can also come from your project’s .env file. In the desktop app and in VS Code it can be kept on your device.',
        'What is made with a secret is covered: a view says so, and shows the value when you press Show. See the guide about secrets.',
      ],
      inputs: [],
      outputs: [
        {
          id: 'out',
          name: 'Value',
          text: 'The value typed: a text for Text, bytes for Hex and Base64.',
        },
      ],
      controls: {
        form: 'How the value is read: Text, Hex or Base64.',
        show: 'Shows what you type.',
        change: 'Types another value in the place of this one.',
        forget:
          'Takes the typed value away, after a question. One that is kept is used then, or what needs it waits for a new one.',
        onDevice:
          'Keeps the value on this device, encrypted, for the documents that you let use it. Not in the browser.',
        inDocument: 'Keeps the value in the document, encrypted with the document’s password.',
        takeOut: 'The value is no longer in the document after the next Save.',
        password: 'Sets another password for the secrets that the document keeps.',
        env: 'Takes the values of the document’s secrets from a .env file.',
      },
      limits: [
        'A name has letters, digits and _, starts with no digit and has at most 64 characters. Two Secrets with one name have one value.',
        'A chain can’t hold a Secret. Wire the value in through a Chain input.',
      ],
      captions: {},
    },
    variables: {
      about: [
        'Names with a value each, kept in the document: the server of your requests, a folder, a user. Every sheet has the same ones, and a value that changes, changes everywhere.',
        'A request and a Template take a variable by its name, without a wire. The node has an output for each one too. A wire goes before a name.',
        'The values can have several environments, one for each server for example. The environment you choose is the whole document’s, and choosing it sends nothing. See the guide about requests.',
      ],
      inputs: [],
      outputs: [
        {
          id: 'variable',
          name: 'Each variable',
          text: 'Its value in the environment that is chosen, a text. One without a value gives nothing.',
        },
      ],
      controls: {
        environment:
          'Chooses the environment for the whole document, adds one, and gives it another name or removes it. It’s there when there are several.',
        newEnvironment: 'Adds an environment, which starts as a copy of the one shown.',
        always:
          'This node stays on the environment it shows, whatever the document uses, until you press the pin beside it. A name in a text always has the document’s.',
        useSecret:
          'In a row’s menu: the value in this environment is that of one of the document’s secrets, or of a new one. Another environment can have another secret.',
        usePlain: 'In a row’s menu: the value is a text again.',
        rename: 'Gives the group another name, on every sheet. In the sidebar, press its name.',
        edit: 'Opens all the document’s variables in the sidebar.',
        delete:
          'Takes these variables and their nodes out of the document, after a question. Closing the node keeps them.',
      },
      limits: [
        'A variable’s name has letters, digits and _, starts with no digit and has at most 64 characters. One name is one variable in the whole document.',
        'A value is saved in the document as you type it, and a secret only by its name. For a password or a key, choose Use a secret.',
        'A chain can’t hold a Variables node. Wire the value in through a Chain input.',
      ],
      captions: {},
    },
    'request.http': {
      about: [
        'Sends a request to an address when you press Send, and gives the reply to what is wired to it. A wire never sends it, and neither does opening the document.',
        'A request that uses the reply of another one can be set to follow it: one press of Send then sends both, one after the other.',
        'A name in double braces makes an input, in the address and in any other text of it: wire a value into it, and it’s sent in that place.',
        'The desktop app sends. In VS Code, in the browser and on the command line, the reply that the document has is there, and Send is off. See the guide about requests.',
      ],
      inputs: [
        { id: 'address', name: 'Address', text: 'The address, in the place of the one typed.' },
        {
          id: 'parameters',
          name: 'Parameters',
          text: 'A record. Each of its keys is sent as a parameter, after those you typed.',
        },
        {
          id: 'headers',
          name: 'Headers',
          text: 'A record. Each of its keys is sent as a header, besides those you typed.',
        },
        {
          id: 'cookies',
          name: 'Cookies',
          text: 'The cookies of another request’s reply, a text such as sid=42, or a record of names and values.',
        },
        {
          id: 'fields',
          name: 'Form fields',
          text: 'A record. Each of its keys is sent as a field of a form, in the body.',
        },
        { id: 'body', name: 'Body', text: 'The bytes that are sent as the body, as they are.' },
      ],
      outputs: [
        { id: 'out', name: 'Body', text: 'What came back, such as a page, a JSON or a picture.' },
        { id: 'status', name: 'Status', text: 'The number the server answered with, such as 200.' },
        {
          id: 'replyHeaders',
          name: 'Headers',
          text: 'The reply’s headers by their names, as the server wrote them. A name that came twice has a list.',
        },
        {
          id: 'replyCookies',
          name: 'Cookies',
          text: 'The cookies for the next request: wire them into its Cookies. They are covered, and never saved in the document.',
        },
        {
          id: 'reply',
          name: 'Reply',
          text: 'All that is known of the reply, as a record: its status and headers, the address that answered, how long each part took, and what was sent.',
        },
        {
          id: 'raw',
          name: 'Raw',
          text: 'The whole reply in bytes as it came, with its first line and its headers.',
        },
        {
          id: 'redirects',
          name: 'Redirects',
          text: 'The redirects that were followed, each as the whole reply it was. It’s there when Follow redirects is on.',
        },
      ],
      controls: {
        method: 'What the server is asked to do, such as GET or POST.',
        send: 'Sends the request, and then those that follow it. It’s Cancel until all of that is over. For a request that came with the document it asks first.',
        only: 'In the menu at the arrow beside Send, when other requests follow: sends this one without them.',
        start:
          'In the same menu, when the request uses the reply of another one: sends that one first, and all that it needs itself.',
        when: 'When it’s sent: only when you press Send, or also after the requests whose replies it uses, such as After Login. It’s there once one of them is wired in, also through other nodes.',
        edit: 'Opens the whole request in the sidebar, where the rest of it is.',
        parameters:
          'What the address has after its question mark, as a table. A parameter switched off stays in the document and isn’t sent.',
        signIn:
          'Bearer, Basic or an API key. Use a secret puts the token or the password into a Secret.',
        headers: 'The headers to send. While you type, the usual names and values are offered.',
        body: 'None, a text, the fields of a form, or the bytes that are wired into Body.',
        follow:
          'Goes on to the address that a redirect gives, up to five times. Off, the redirect is the reply.',
        limit: 'How long it waits for all of the reply: 1 to 3,600 seconds.',
        largest: 'A reply with a larger body is an error: 1 to 256 MiB.',
        save: 'On, the next Save puts the reply into the document. Off, the reply is there until you close the document.',
        keepCopy: 'Makes an Input of the body, which stays as it is when you send again.',
        keepCookies: 'Makes a Secret of the cookies, which you can keep as any other.',
        remove:
          'Takes the reply away, after a question. It’s no longer in the document after the next Save.',
      },
      limits: [
        'HTTP/1.1, and for https:// TLS 1.2 or newer. A certificate that isn’t right is an error.',
        'A secret is never sent in an address, and without encryption only to this computer.',
        'Cookies, and a reply that one of your secrets came back in, are never saved in the document.',
        'A chain can’t hold an HTTP request. Wire the reply in through a Chain input.',
      ],
      captions: {
        item: 'The number goes into the address, and the reply’s body is parsed. The reply is saved in the document, so you see it without sending anything.',
      },
    },
    reroute: {
      about: [
        'Double-click a wire to put one on it, or choose it when you drop a wire on an empty place. A value passes through unchanged, whatever its type. {{keys:reroute.turn}} turns a selected one, and its menu sets the side each socket faces.',
      ],
      inputs: [{ id: 'in', name: 'Input', text: 'The value that passes through.' }],
      outputs: [{ id: 'out', name: 'Output', text: 'The same value, for any number of wires.' }],
      controls: {
        delete: 'Removes the dot and joins its wires, so nothing after it loses its value.',
      },
      limits: [],
      captions: { split: 'One wire comes in, and two leave for two views of the same bytes.' },
    },
    'monitor.hex': {
      about: [
        'Each row has the offset of its first byte, the bytes in hex and the characters they stand for. A byte that isn’t a printable character is a dot. The view reads only the rows it shows, so a value of any size scrolls at once.',
        'Drag over bytes to select them. What you select in a Tree view, or a block you click in an Entropy view, is marked here when this view shows the same bytes: for a Tree view, those its record was parsed from.',
      ],
      inputs: [
        {
          id: 'in',
          name: 'Value',
          text: `${FOLLOWS} A number, or true or false, shows as its value. A record has no bytes to show: use a Tree view.`,
        },
      ],
      outputs: [],
      controls: {
        goTo: 'Type an offset in hex (0x1f00) or decimal (7936) to go there.',
        start: 'Goes to the first byte.',
        end: 'Goes to the last byte.',
        copy: 'Copies the selected bytes as hex, or all of them.',
        save: SAVE_ITEM,
        window: WINDOW,
      },
      limits: [
        'A row has 16 bytes, or 8 when the node is too narrow for them.',
        'Up to 16 MiB of hex text can be copied, which is a little over 5 MiB of bytes. Select a part of a larger value.',
      ],
      captions: {
        'utf-8': 'The euro sign is one character and three bytes in UTF-8: e2 82 ac.',
      },
    },
    'monitor.text': {
      about: [
        'The encoding is how the view reads bytes; the value itself doesn’t change. A text value is always UTF-8 and shows as it is. With Auto the view looks at the start of the bytes and names the encoding it found.',
        'A record wired in shows as JSON, a number as its value with its width. An XML or HTML tree can’t be written as JSON: use a Tree view for it.',
      ],
      inputs: [{ id: 'in', name: 'Value', text: FOLLOWS }],
      outputs: [],
      controls: {
        encoding: 'The encoding the bytes are read in. Auto chooses one for you.',
        goTo: 'Type a line’s number, or an offset in hex, to go there.',
        start: 'Goes to the first line.',
        end: 'Goes to the last line.',
        copy: 'Copies the whole text, or what is selected.',
        save: SAVE,
        window: WINDOW,
      },
      limits: [
        'Auto reads the first 64 KiB.',
        'Text of up to 16 MiB can be copied. Select a part of a larger one.',
      ],
      captions: {
        encoding:
          'The byte e9 is é in ISO-8859-1. On its own it isn’t valid UTF-8, so the encoding matters.',
      },
    },
    'monitor.tree': {
      about: [
        'Wire it after a parser, such as Parse JSON, Parse XML or Parse CSV. Fold a row with its arrow or the arrow keys. The line at the bottom has the path of the selected row.',
        'Pin a row to give its value out on a port. The pin keeps its path, not the row: when other data comes in, the port gives what the path finds there. Edit the path, or choose the type the port gives, under Pins.',
      ],
      inputs: [
        {
          id: 'in',
          name: 'Record',
          text: 'A parser’s output, or a list, whose items are its rows.',
        },
      ],
      outputs: [
        {
          id: 'pin',
          name: 'A pinned value',
          type: 'the type chosen on the pin',
          text: 'Each pin has an output of its own.',
        },
      ],
      controls: {
        query: 'Adds a Query on the same record, to find values with an expression.',
        copyPath: 'Copies the selected row’s path.',
        pins: 'The pinned rows, each with its path, its value and its type.',
        rowActions:
          'A row’s menu: copy its value, its key or its path, read a long value in full, or make a Query from it.',
        copy: 'Copies the whole record as text.',
        save: SAVE,
        window: WINDOW,
      },
      limits: ['A value of up to 16 MiB can be copied.'],
      captions: {
        pin: 'The row “name” is pinned: its path `$.name` finds Ada, and the port gives it out.',
      },
    },
    'monitor.entropy': {
      about: [
        'Entropy says how evenly a block’s bytes are spread over the 256 values. Text has about 4 to 5 bits per byte. Compressed and encrypted data are close to 8, and a run of one byte is 0, so a file’s parts stand out.',
        'Click a block to mark its bytes in a Hex view of the same value.',
        'It also draws a histogram: wire one of Histogram’s outputs into it, or Byte frequency’s Counts. The view is then a Histogram view, with a bar for each value from 0x00 to 0xFF, and has no Block and no choice between the two graphs. Any list of 256 whole numbers, 0 or more, works.',
      ],
      inputs: [
        { id: 'in', name: 'Bytes', text: 'The bytes to measure, or a list of 256 counts to draw.' },
      ],
      outputs: [],
      controls: {
        entropy: 'A bar for each block, from 0 to 8 bits per byte.',
        frequency: 'How many times each byte value, 0x00 to 0xFF, is there.',
        block:
          'The bytes in a block: a number, or a size such as 4k or 1m. 4096 unless you choose.',
        save: `${SAVE_ITEM} Of counts, a CSV with each value and its count.`,
        window: WINDOW,
      },
      limits: [
        'A block has 16 bytes to 16 MiB.',
        'A block of 16 bytes can show at most 4 bits per byte: it has no room for more than 16 different values.',
        'It draws one list of counts. For red, green and blue side by side, use three views.',
      ],
      captions: {
        blocks:
          'The first 16 bytes are all different and the next 16 all the same: 4 bits per byte, then 0. Over the whole value it’s 2.83.',
      },
    },
    'monitor.image': {
      about: [
        'The kind of picture is read from the bytes, not from a file’s name. Of an animated picture it shows the first frame. The bar over it has its type, its size in pixels and the size of its bytes.',
      ],
      inputs: [{ id: 'in', name: 'Bytes', text: 'A picture’s bytes.' }],
      outputs: [],
      controls: {
        channels:
          'Which of an image’s channels it draws: red, green, blue and alpha. A click switches one, a double-click leaves only that one, as grey, and again brings all back. The value stays as it is, and so do Copy and Save. An amber outline says that one is off.',
        showPixels:
          'For a JPEG, a PNG, a GIF, a BMP or a WebP: puts Decode image before the view, or uses the one there is, so it shows the file’s own pixels and their channels.',
        fit: 'Fits the whole picture in the view.',
        zoomOut:
          'One step back; from 1:1, one screen pixel for each of the picture’s, it goes to Fit.',
        zoomIn: 'One step closer, up to 16 screen pixels for each of the picture’s.',
        copy: 'Copies the picture to the clipboard.',
        copyText:
          'Copies an SVG as its text. It’s there when the SVG can’t be copied as a picture.',
        save: SAVE_ITEM,
        window: WINDOW,
      },
      limits: [
        'It shows PNG, JPEG, GIF, WebP, BMP, ICO and SVG.',
        'The bytes can be up to 64 MiB, and the picture up to 100 megapixels.',
        'A picture that isn’t a PNG is copied as one, up to 4096 × 4096 pixels or as many in another shape.',
      ],
      captions: { svg: 'An SVG typed as text is a picture too.' },
    },
    'monitor.check': {
      about: [
        'Wire a value into it and add a check: what to look at, the test, and what to compare with. The values take letters, a, b, c, in the order they’re wired. A check can compare two of them.',
        'Each row shows whether it passed, and a failed one says what it found. Put a name on a check with a double-click.',
        'Its two outputs let the sheet go on from the verdict. A check whose input isn’t wired or has no value isn’t checked, and counts as not passed.',
      ],
      inputs: [
        {
          id: 'a',
          name: 'a, b, c, …',
          text: 'Any value. A free port for one more is there until all 26 letters are used.',
        },
      ],
      outputs: [
        { id: 'passed', name: 'passed', text: 'True when every check passed.' },
        { id: 'failures', name: 'failures', text: 'How many didn’t pass: failed, or not checked.' },
      ],
      controls: {
        add: 'A new row on the first input.',
        more: 'A row’s menu: name it, duplicate it, move it, turn it off or remove it.',
        save: 'Writes the first value wired in to a file, not the checks’ results.',
        window: WINDOW,
      },
      limits: [
        'A Check has at most 64 rows.',
        'Types are strict: the text “11” isn’t the number 11. Convert one of them first, or use “is number”.',
      ],
      captions: {
        verdict:
          'The size is right, but the text starts with a small h. One of two checks failed, so passed is false.',
      },
    },
    'monitor.diff': {
      about: [
        'Wire the older value into A and the newer one into B. Lines shows what was removed from A and what was added in B, with the characters that differ marked in each pair. Bytes shows the bytes that differ at the same offset.',
        'Texts open in Lines, other bytes in Bytes, until you choose. Two records are compared by their JSON. Unchanged lines fold; click the fold to see them.',
      ],
      inputs: [
        { id: 'a', name: 'A', text: 'The first value: a text, bytes or a record.' },
        { id: 'b', name: 'B', text: 'The value compared with it.' },
      ],
      outputs: [
        {
          id: 'same',
          name: 'same',
          text: 'True when nothing differs, with the options that are on.',
        },
        {
          id: 'changes',
          name: 'changes',
          text: 'How many changes there are. Lines removed and added in one place are one change.',
        },
        {
          id: 'patch',
          name: 'patch',
          text: 'The changes as a text, a unified diff: applied to A, it gives B. It names the two sides A and B. Empty when nothing differs. Only Lines gives one.',
        },
      ],
      controls: {
        lines: 'Compares line by line.',
        bytes: 'Compares byte by byte, at the same offsets.',
        previous: 'Goes to the change before.',
        next: 'Goes to the next change.',
        ignoreWhitespace: 'For Lines: spaces and tabs don’t count as a difference.',
        ignoreCase: 'For Lines: upper and lower case match.',
        compareLineEndings: 'For Lines: LF and CRLF count as a difference. Without it they don’t.',
        copy: 'Copies the differences: the patch for Lines, with the names of the two nodes, or the ranges for Bytes.',
        save: 'Writes the same to a file you choose.',
        window: WINDOW,
      },
      limits: [
        'Lines stops after 10,000 changed lines, and says where it stopped. Then there is no patch.',
        'With line endings, spaces or case ignored, the patch leaves those differences out, so it may not give B byte for byte.',
        'The patch is UTF-8 text, also when A and B are UTF-16.',
        'Bytes shows the first 65,536 ranges that differ.',
      ],
      captions: {
        lines:
          'The second line changed. A line removed and one added in its place count as one change, so `same` is false and `changes` is 1.',
      },
    },
    'monitor.report': {
      about: [
        'Write Markdown, and put a slot where a value belongs: `${total}`. The slot adds a port of its name, and the preview shows what is wired to it. The report follows the sheet, so it’s always up to date.',
        'A slot can show its value in other ways: a list as a table, bytes as a picture or a Hex view. Choose them in the slot’s options.',
        'Save it as one page of HTML with its pictures in it, or as Markdown. A picture from the web goes in once you embed it; until then the report has only its address.',
      ],
      inputs: [
        {
          id: 'slot',
          name: 'A slot',
          type: 'any value',
          text: 'Each name in the text has an input. The same name twice is one input.',
        },
      ],
      outputs: [{ id: 'html', name: 'html', text: 'The report as HTML, for another node.' }],
      controls: {
        edit: 'The text alone. {{keys:report.bold}}, {{keys:report.italic}} and {{keys:report.link}} make bold, italic and a link.',
        split: 'The text with its preview beside it.',
        preview: 'The finished report alone.',
        syntax: 'How slots are written, so they don’t clash with the text around them.',
        insert: 'Chooses an output of this sheet, writes its slot and wires it.',
        images: 'The pictures kept in the document. Replace or remove them here.',
        show: 'Opens the report in the monitor sidebar.',
        copy: 'Copies the report as Markdown.',
        save: 'Writes the report to a file, as HTML or Markdown.',
        window: WINDOW,
      },
      limits: [
        'A slot shows the first 64 KB of a text.',
        'A picture kept in the report can be up to 10 MB.',
      ],
      captions: { slot: 'The slot `${total}` shows the sum, and changes with the list.' },
    },
    'monitor.save': {
      about: [
        'Choose the file once, then press Write each time you want the value in it. Nothing is written until you do. The file is remembered on this device only, never in the document.',
        'For a list of images or bytes, choose a folder and press Write. Images are written as PNG and each file is numbered in list order.',
        'In a browser that can’t write to a file you chose, each write is a download, and a list can’t be written.',
      ],
      inputs: [
        { id: 'in', name: 'Bytes', text: 'The bytes to write. A text is written as UTF-8.' },
      ],
      outputs: [],
      controls: {
        choose: 'Opens the system’s dialog for a file’s name and place, or for a list’s folder.',
        write:
          'Writes the value to the file, or each item of an image or byte list to the chosen folder.',
        adopt: 'Uses the file that another copy of this sheet writes to.',
        another: 'Writes to another file from now on.',
        forget: 'Takes the file or the folder off this node. What was written stays.',
      },
      limits: [
        'Of lists, it writes those of images and of bytes. For the others, pick an item with Item at, or put the items together with Join.',
        'A chain can’t hold one: a chain only computes.',
      ],
      captions: {},
    },
    chainInput: {
      about: [
        'It’s in the picker while a chain is open. Each one is an input of every node that uses the chain, by the name you give it here.',
        'What it carries is set by the first wire made to it, or chosen on its chip.',
      ],
      inputs: [],
      outputs: [{ id: 'out', name: 'Value', text: 'What the wire outside the chain brings in.' }],
      controls: {
        default:
          'The value used when nothing is wired to the input. Without one, the input needs a wire.',
        test: 'The value used while the chain is open on its own, to try it out.',
      },
      limits: [
        'A default or a test value has at most 64 KiB, and all of a chain’s typed values at most 1 MiB together.',
        'A record can’t be typed, so a record’s input has no default.',
      ],
      captions: {
        chain:
          'Inside the chain “Bytes to hex”. The sheet it opens as uses the chain once: select it and press Enter to see this.',
      },
    },
    chainOutput: {
      about: [
        'It’s in the picker while a chain is open. Each one is an output of every node that uses the chain, by the name you give it here.',
      ],
      inputs: [{ id: 'in', name: 'Value', text: 'What the chain gives out on this output.' }],
      outputs: [],
      controls: {},
      limits: ['Chains can be inside other chains, up to 16 deep.'],
      captions: {
        chain:
          'Inside the chain “Bytes to hex”. The sheet it opens as uses the chain once: select it and press Enter to see this.',
      },
    },
    tree: {
      about: [
        'Type the names and the values, or drop a wire on a row’s key or value to take it from the sheet. A wire dropped on the node below its rows adds one. Write the record as text with Format JSON, Format YAML or another Format operation.',
        'Put `${value}` in a text row to use the wired value inside a longer text, and `${key}` to use the row’s key.',
        '{{keys:tree.up}} and {{keys:tree.down}} move the selected row, {{keys:tree.nest}} puts it into the Object or Array above it.',
      ],
      inputs: [
        {
          id: 'key',
          name: 'A row’s key',
          type: 'text',
          text: 'The name of a row in an Object, taken from a wire.',
        },
        {
          id: 'value',
          name: 'A row’s value',
          type: 'any value',
          text: 'A row’s value, taken from a wire. It has the wire’s own type.',
        },
      ],
      outputs: [{ id: 'out', name: 'Record', text: 'The record the rows make.' }],
      controls: {
        addChild: 'Adds a row inside this Object or Array.',
        addSibling: 'Adds a row after this one.',
        kind: 'What the row holds: Object, Array, Text, Number, True/False or Null.',
        bytes: 'How wired bytes are written: Base64, Hex or Text.',
        missing: 'Whether a row whose wire has no value fails, is null or is left out.',
        perItem: 'In an Array: its one row is repeated for each item of the list wired to it.',
        paste: 'Makes the rows from a JSON text, in place of those that are there.',
      },
      limits: ['A Tree has at most 256 rows, 64 levels and 256 wired keys and values.'],
      captions: {
        record: 'One value typed and one wired, written as JSON by Format JSON.',
      },
    },
  },
};

export default texts;
