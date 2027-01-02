/** The command-line program's texts: its help, its errors, and what it says of a document */
export default {
  program: 'bineye-cli',
  product: 'BinEye',
  summary: 'Runs a BinEye document without opening a window.',
  version: 'BinEye {{version}}',
  help: {
    usage: 'Usage: {{line}}',
    command: '<command>',
    options: '[options]',
    commandsTitle: 'Commands:',
    argumentsTitle: 'Arguments:',
    optionsTitle: 'Options:',
    examplesTitle: 'Examples:',
    exitCodesTitle: 'Exit codes:',
    repeats: 'May be given more than once.',
    choices: 'One of {{choices}}; without it, {{first}}.',
    more: 'For help with one command: {{program}} <command> --help',
  },
  // What each number the program ends with means, whatever the command
  exitCodes: {
    done: 'Everything asked for was given',
    incomplete: 'A result has an error or couldn’t be run, or a Check failed',
    usage: 'The command has an option, a name or a value that can’t be used',
    unreadable: 'The document can’t be read, or needs a newer BinEye',
    refused: 'Something wasn’t allowed',
  },
  options: {
    help: { help: 'Shows this help' },
    version: { help: 'Shows the version' },
    format: {
      value: 'FORMAT',
      help: 'How the answer is printed',
    },
  },
  commands: {
    arguments: {
      document: {
        value: '<document>',
        help: 'A .bineye or a .bitsmixer.bineye file',
      },
    },
    describe: {
      summary: 'Shows what a document takes and gives, and the names to use with run',
      options: {
        values: {
          help: 'Also shows the values saved in the document. One of them may be a key',
        },
      },
      examples: {
        plain: 'The inputs and outputs of a document',
        values: 'The same, with the values it was saved with',
      },
    },
    ops: {
      summary: 'Finds ops, other nodes and chains by their names, or shows an op’s page',
      arguments: {
        words: {
          value: 'WORDS',
          help: 'Words of a name, or of another name it’s found by, as in the app’s list of ops; the nodes of a Words calculator are found too. Without them: every op of BitsMixer, by category, then the other nodes and the library’s chains',
        },
      },
      options: {
        id: {
          value: 'OP',
          help: 'Shows the page of the op with this id, or of a kind of node: its inputs, outputs, parameters, errors and examples',
        },
      },
      examples: {
        all: 'Every op, by category',
        search: 'The ops found by a word',
        id: 'The page of one op',
      },
    },
    mcp: {
      summary: 'Serves BinEye’s tools to an AI agent, over MCP',
      options: {
        'allow-read': {
          value: 'DIR',
          help: 'Lets the agent read the files in this folder and the folders in it',
        },
        'allow-write': {
          value: 'DIR',
          help: 'Lets the agent read and write the files in this folder and the folders in it',
        },
      },
      examples: {
        plain: 'The server, with the folders allowed in BinEye’s settings',
        folders: 'The same, on a machine without the app',
      },
      notes: {
        client:
          'The agent’s program starts it and talks to it over stdin and stdout; nobody types to it. It ends when its stdin ends.',
        folders:
          'An agent reads and writes files only in the folders the user allowed: in BinEye, Settings, Agents, and with --allow-read and --allow-write. A folder added in the settings holds at once. No agent can change that list, and BinEye’s own data folder is never allowed.',
        stdout: 'stdout carries the protocol’s messages only; anything else goes to stderr.',
      },
    },
    run: {
      summary: 'Runs a document and prints its results',
      options: {
        in: {
          value: 'NAME=VALUE',
          help: 'Sets an input. The value is read as if you typed it there: hex digits for an Input that shows hex, a number for a Number. NAME=@FILE takes a file, NAME=- what is piped in',
        },
        'in-text': {
          value: 'NAME=VALUE',
          help: 'Sets an input to text, as it is: never a file, and in UTF-8 for an Input that shows hex',
        },
        'in-id': {
          value: 'SHEET/NODE=VALUE',
          help: 'Sets an input by its id, for one without a name. describe shows the ids',
        },
        inputs: {
          value: 'FILE',
          help: 'Sets the inputs in a JSON file: {"NAME": "VALUE"}, or [{"name": "NAME", "file": "FILE"}] to give one a file',
        },
        out: {
          value: 'NAME[=FILE]',
          help: 'The result to give, by its name or its id. Without it: every output that has a name. NAME=FILE writes all of it into the file, with --allow-writes, and prints where it went',
        },
        'out-id': {
          value: 'SHEET/NODE.PORT[=FILE]',
          help: 'A result by its id: any output of any node. describe shows the ids. =FILE as for --out',
        },
        sheet: {
          value: 'SHEET',
          help: 'Every result on a sheet, by its name or its id',
        },
        all: {
          help: 'Every result of the document',
        },
        format: {
          value: 'FORMAT',
          help: 'text for reading, json with everything known of each result, raw for exactly the bytes of one result',
        },
        'secrets-file': {
          value: 'FILE',
          help: 'Takes the values of the document’s secrets from a .env file, NAME=value a line. Names the document has no secret for are left alone',
        },
        'secret-env': {
          value: 'NAME[=VARIABLE]',
          help: 'Takes the value of the secret NAME from the environment variable of that name, or from VARIABLE. It is used where the file has the name too. describe shows the names',
        },
        'password-env': {
          value: 'VARIABLE',
          help: 'Opens the secrets that the document keeps itself, with the password in this environment variable. --secret-env and --secrets-file go before them',
        },
        'secrets-env': {
          help: 'Takes every secret of the document that has an environment variable of its name from there. For a pipeline that sets them all, and a document you trust',
        },
        'device-secrets': {
          help: 'Takes the secrets kept on this computer that BinEye may give this document, as you allowed it there. The file’s go before them',
        },
        'device-secret': {
          value: 'NAME',
          help: 'Takes this secret from those kept on this computer, for this run, whether or not the document is allowed to use it in BinEye',
        },
        'device-password-env': {
          value: 'VARIABLE',
          help: 'Opens the secrets kept on this computer with the master password in this environment variable, where they have one',
        },
        environment: {
          value: '[GROUP=]NAME',
          help: 'Uses this environment of the document’s variables for this run. Its group goes before it where more than one has the name. describe shows them',
        },
        'show-secret': {
          value: 'NAME',
          help: 'Gives this result though it is made with a secret, by its name or its id',
        },
        'max-time': {
          value: 'SECONDS',
          help: 'Stops when the results take longer than this',
        },
        checks: {
          help: 'Also runs every Check of the document, and ends with 1 when one fails. Without --out, --sheet or --all: only the Checks',
        },
        'allow-writes': {
          help: 'Allows writes requested with --out NAME=FILE or --out-id ID=FILE',
        },
        overwrite: {
          help: 'Lets run replace a file that is there already. Without it, run stops before it starts',
        },
        each: {
          value: 'PATTERN',
          help: 'Runs the document once for each file the pattern matches, in quotes: * is any characters of a name, ? one, ** any folders, or every file below when it ends the pattern. In the order of their names',
        },
        'in-each': {
          value: 'NAME',
          help: 'The input each file of --each is given to',
        },
        stop: {
          help: 'With --each: stops at the first input file that fails a Check or can’t give every requested result',
        },
      },
      examples: {
        plain: 'Every named result, with the values saved in the document',
        file: 'One result, from a file of yours',
        pipe: 'Reads what is piped in, and writes the bytes to a file',
        all: 'Every result, for a program to read',
        checks: 'Only the Checks, for a build to stop on a failure',
        write: 'Writes one result into a file',
        each: 'One result for each file, written beside the others as out/NAME.txt',
        secrets: 'The Checks, with the values of the secrets from a file',
        showSecret: 'A result that is made with a secret, whose value is in the environment',
        environment: 'The Checks in another environment, its secrets from environment variables',
        device: 'The Checks, with the secrets that BinEye keeps on this computer',
      },
      notes: {
        saved: 'An input you don’t set keeps the value saved in the document.',
        secret:
          'What you type in a command stays in the shell’s history, and other programs can see it. Give a Secret’s value with --secret-env or --secrets-file, the document’s password with --password-env, those kept on this computer with --device-secrets, and a key that goes into an input as NAME=@FILE or NAME=-.',
        covered:
          'A result made with a secret isn’t given: run names the secret and ends with 1, and the other results are given. --show-secret gives one all the same. A Report has (covered) in place of such a value. A Check says whether it passed, and never the value.',
        names:
          'When two sheets have an input of the same name, write Sheet/Name. describe shows each name as run takes it.',
        each: 'A List takes an item a line. Anything awkward to quote can go in the file for --inputs.',
        checks:
          'A Check is a result too: one that --out, --sheet or --all asks for, or that --checks runs, ends with 1 when it fails.',
        write:
          'A result written into a file is all of it: the bytes that --format raw gives, a picture as a PNG, the text of a Check, a Diff, an Entropy view or a Report, with every line the text form leaves out. Each file gets its name only once the write is complete. A folder that isn’t there isn’t made. A result can’t go into the document, or into a file the run reads.',
        save: 'A Save to file node writes only where --out NAME=FILE says, and only with --allow-writes: the document never says where. Without them it gives its value like any output. A list is one output here too: the folder chosen in the app isn’t used.',
        patch:
          'A Diff in Lines gives a patch of the lines it shows removed and added, whole with --out NAME=FILE (in json it is cut at 64 KB), with its own options: when it ignores line endings, white space or case, applying the patch may not give B byte for byte, and the program says why. A side in another encoding than UTF-8 (UTF-16, Latin-1…) is in the patch as its text, in UTF-8: that patch is of the text, not of the file.',
        batch:
          'With --each, run prints a line for each file, then one with the counts: done, not done and left. The document is read once, and what doesn’t depend on the file is worked out once. In --out NAME=FILE, {name} and {ext} are each file’s name without its extension, and its extension. --max-time is for all the files.',
        report:
          'A Report gives its page in Markdown, as BinEye saves it; written with --out NAME=FILE into a file named .html or .htm, the page in HTML. An Entropy view in it is its numbers, and the result’s notRun says so.',
        damaged:
          'A result that comes from a value that is damaged in the document’s file is given all the same, with a warning that names it. So is one that left something out: items that didn’t fit, or what a picture’s file lacks. In json the warnings are in warnings, only where there are any.',
      },
    },
  },
  // A command that can't be understood
  usage: {
    error: '{{program}}: {{text}}',
    more: 'For help: {{line}} --help',
    didYouMean: 'Did you mean {{nearest}}?',
    unknownCommand: '“{{given}}” isn’t a command.',
    document: 'To run a document: {{line}}',
    unknownOption: 'There is no option {{given}}.',
    unknownOptionOf: '{{command}} has no option {{given}}.',
    needsValue: '{{option}} needs a value: {{option}} {{value}}',
    takesNoValue: '{{option}} takes no value.',
    givenTwice: '{{option}} can be given only once.',
    choice: '{{option}} can’t be “{{given}}”: it’s one of {{choices}}.',
    missingArgument: '{{command}} needs a document: {{line}}',
    extraArgument: '“{{given}}” is one too many. Put a path or a value with spaces in quotes.',
    seconds: '{{option}} takes a number of seconds above 0, not “{{given}}”.',
  },
  // The names of inputs and outputs
  names: {
    noInput: 'The document has no input called “{{given}}”.',
    noInputId: 'The document has no input with the id “{{given}}”.',
    noOutput: 'The document has no output called “{{given}}”.',
    noOutputId: 'The document has no output with the id “{{given}}”.',
    outputGiven: '“{{given}}” is an output of the document: --out gives it.',
    inputGiven: '“{{given}}” is an input of the document: --in sets it.',
    ambiguous: '“{{given}}” can mean more than one of these. Use one as it’s written here:',
    ambiguousValue: '{{use}} with the value “{{value}}”',
    inputs: 'It has these:',
    outputs: 'It has these:',
    noneInputs: 'It has no inputs to set.',
    noneOutputs: 'It has no outputs.',
    nothing: 'The document has no outputs.',
    noSheet: 'The document has no sheet called “{{given}}”.',
    sheets: 'It has these:',
    sheetNoOutputs: 'The sheet “{{given}}” has no outputs.',
    more: 'and {{count}} more: {{program}} describe shows all of them',
    noEquals: '{{option}} needs a name and a value: {{option}} {{value}}',
    setTwice: '“{{name}}” is set twice. Give it one value.',
    nothingNamed:
      'No output of this document has a name, so there is nothing to give by itself. Name a view in BinEye, give them all with --all, or ask for one:',
  },
  // --environment, and an agent's `environments`
  environments: {
    unknown: 'The document has no environment called “{{given}}”.',
    known: 'It has these:',
    none: 'The document has no environments to choose from.',
    ambiguous: 'More than one environment is called “{{given}}”. Use one as it’s written here:',
    twice: 'The environment of “{{group}}” is given twice. Give it one.',
  },
  // The value given for an input
  input: {
    problem: '“{{name}}”: {{text}}',
    noFileName:
      'There is no file name after the @. Write {{name}}=@FILE, or use --in-text for a value that starts with @.',
    file: 'This input takes a file: {{name}}=@FILE, or {{name}}=- for what is piped in.',
    fileProblem: '{{file}}: {{text}}',
    stdinTwice: 'What is piped in can go to one input only.',
    stdin: 'What is piped in couldn’t be read.',
    stdinSpace: 'There isn’t enough room in the temporary folder for what is piped in.',
    cantHold: '{{encoding}} can’t hold {{chars}}.',
    encoding: 'This BinEye doesn’t know the encoding “{{encoding}}”, so it can’t read text for it.',
    integer: 'This takes a whole number: 1234, 0x4D2, 0b1010 or 0o17.',
    integerSize: 'This number needs more than 1,024 bits.',
    float: 'This takes a number, such as 1.5 or 2e-3.',
    range: 'This takes a number from {{min}} to {{max}}.',
    switch: 'A switch is on or off.',
    notText: 'The file isn’t UTF-8 text.',
    tooLong: 'The file is too large for a number.',
    items: 'An item of a List can’t hold a line break.',
    json: '{{file}} isn’t JSON that can be read: {"NAME": "VALUE"}.',
    jsonTooLarge: '{{file}} is too large. Give large values as files.',
    jsonEntry: 'Entry {{entry}} of {{file}} needs a “name” or an “id”, and a “value” or a “file”.',
    jsonValue:
      '“{{name}}” in {{file}}: a value is text, a number, true or false, or a list of them.',
    jsonNumber:
      '“{{name}}” in {{file}}: JSON would round this number. Write it in quotes to keep all its digits.',
    jsonList: '“{{name}}” in {{file}}: only a List takes a list of values.',
  },
  // The values of the document's secrets, and what is made with them
  secrets: {
    covered_one:
      '“{{name}}” is made with the secret {{names}}. Add --show-secret {{use}} to give it anyway.',
    covered_other:
      '“{{name}}” is made with the secrets {{names}}. Add --show-secret {{use}} to give it anyway.',
    noSuchOption:
      'There is no option --secret, as a value typed in a command stays in the shell’s history. Name an environment variable with --secret-env NAME, or a file with --secrets-file FILE.',
    noCommand: 'The command’s name is missing, such as run, or there is a word too many before it.',
    extraArgument:
      'There is a word too many. --secret-env and --password-env take a variable’s name and --secrets-file a file’s, never a value.',
    extraArgumentDevice:
      'There is a word too many. --device-secret takes a secret’s name and --device-password-env a variable’s, never a value.',
    unknown: 'The document has no secret with that name.',
    noneInDocument: 'It has no secrets.',
    noInput:
      '“{{name}}” is a secret of the document. Give its value with --secret-env or --secrets-file.',
    // The value that --secret-env takes from the environment
    notSet: 'The environment variable {{name}} isn’t set.',
    noVariable:
      'For {{name}}: there is no environment variable with the name after the =. Put the variable’s name there, never the value.',
    variableEmpty: 'The environment variable for {{name}} is empty.',
    variableNotText: 'The environment variable for {{name}} isn’t text that can be read.',
    variableNotHex: 'The environment variable for {{name}} isn’t hex.',
    variableNotBase64: 'The environment variable for {{name}} isn’t Base64.',
    // The file of --secrets-file
    noFile:
      'There is no file with the name given to --secrets-file, which takes a file’s name and never a value.',
    tooLarge: '{{file}} is too large for a file of secrets: 1 MB is the most.',
    notUtf8: '{{file}} isn’t UTF-8 text.',
    // Said after the secret's name: “API_KEY”: …
    notInFile: 'It isn’t in {{file}}.',
    fileEmpty: 'It has no value in {{file}}.',
    notRead: 'Line {{line}} of {{file}} couldn’t be read.',
    fillsIn:
      'Line {{line}} of {{file}} has a $ that puts another value in, which isn’t done here. Write the whole value, or put it in single quotes to use it as it is.',
    fileValueNotHex: 'Its value in {{file}} isn’t hex.',
    fileValueNotBase64: 'Its value in {{file}} isn’t Base64.',
    linesNotRead_one: 'Line {{lines}} couldn’t be read.',
    linesNotRead_other: 'Lines {{lines}} couldn’t be read.',
    // The secrets that the document keeps itself, and --password-env
    keptInDocument:
      'It is kept in the document. Give the document’s password with --password-env NAME, or a value with --secret-env {{name}}.',
    keepsNone:
      'The document keeps no secrets, so it has no password. describe shows where each one is kept.',
    noPassword:
      'There is no environment variable with the name given to {{option}}, which takes a variable’s name and never the password.',
    passwordEmpty: 'The environment variable for the document’s password is empty.',
    passwordNotText:
      'The environment variable for the document’s password isn’t text that can be read.',
    wrongPassword: 'The secrets in the document don’t open with this password.',
    damaged: 'The secrets in the document are damaged and can’t be read.',
    newer: 'The secrets in the document were made by a newer BinEye. Update to open them.',
    noMemory: 'There isn’t enough memory to open the secrets in the document.',
    keptValueNotHex: 'Its value in the document isn’t hex.',
    keptValueNotBase64: 'Its value in the document isn’t Base64.',
    // Said after the secret's name, of one that no option gave a value
    noValue: 'It has no value. Give it with --secret-env {{name}} or --secrets-file FILE.',
    onDevice: 'This computer has it: add --device-secrets.',
    onDeviceNamed: 'This computer has it: add --device-secret {{name}}.',
    deviceNotAllowed:
      'This computer has it, but the document isn’t allowed to use it in BinEye. Add --device-secret {{name}} to use it for this run.',
    // The secrets kept on this computer, and --device-password-env
    notOnDevice: 'This computer has no secret {{name}}.',
    deviceDamaged: 'The secrets on this computer are damaged and can’t be read.',
    deviceNewer: 'The secrets on this computer were made by a newer BinEye. Update to open them.',
    deviceFailed: 'The secrets on this computer couldn’t be read.',
    deviceLocked:
      'The system’s keyring is locked, and the secrets on this computer with it. Unlock it and try again.',
    deviceNeedsPassword:
      'The secrets on this computer have a master password. Give it with --device-password-env NAME.',
    deviceWrongPassword: 'The secrets on this computer don’t open with this master password.',
    deviceNoPassword: 'The secrets on this computer have no master password.',
    devicePasswordEmpty: 'The environment variable for the master password is empty.',
    devicePasswordNotText:
      'The environment variable for the master password isn’t text that can be read.',
    devicePasswordAlone: '--device-password-env needs --device-secrets or --device-secret.',
    deviceKeyLost: 'The secrets on this computer can’t be opened any more: their key is gone.',
    deviceSandbox:
      'It is kept by BinEye’s snap or Flatpak, which only BinEye itself can open unless it has a master password.',
    deviceNoSystem: 'The secrets on this computer can’t be opened by this system.',
    deviceNoService: 'This system has no keyring to open the secrets on this computer with.',
    deviceNoKeyring: 'No keyring is set up on this system to open its secrets with.',
    deviceOverSsh: 'The Mac’s keychain can’t be used over SSH, and the secrets are locked with it.',
    deviceValueNotHex: 'Its value on this computer isn’t hex.',
    deviceValueNotBase64: 'Its value on this computer isn’t Base64.',
    // --show-secret
    showsCheck: '“{{name}}” is a Check: it says whether it passed, and never the value.',
    showsNotAsked: '“{{name}}” isn’t among the results asked for. Add {{option}}.',
  },
  file: {
    missing: 'There is no file at {{path}}.',
    denied: '{{path}} can’t be opened. Do you have permission to read it?',
    locked:
      '{{path}} is in use by another program, such as BinEye with the document open. Close it there, and try again.',
    virus: 'The antivirus doesn’t let {{path}} be opened.',
    notRegular: '{{path}} isn’t a file.',
    unreadable: '{{path}} can’t be read any more.',
    outside:
      'BinEye can’t read {{path}}: agents have no access to the folder {{folder}}. To allow it, open BinEye, Settings, Agents, and add the folder with “Read”. Without the app, start the server with --allow-read "{{folder}}".',
    // In a folder allowed already: a link leads out of it, or the folder isn't there
    outsideAllowed:
      'BinEye can’t read {{path}}: it leads out of {{folder}}, the folder agents may use, through a link. Give a file that is in the folder itself.',
    outsideGone:
      'BinEye can’t read {{path}}: {{folder}}, the folder agents may use, isn’t there. If it was moved, allow it where it is now.',
    outsideUnseen:
      'BinEye can’t read {{path}}: it only sees the folders picked in it, and {{folder}} isn’t one of them any more. In BinEye, Settings, Agents, remove the folder and add it again. If that doesn’t help, copy the agent’s setup again there.',
    outsideUnknown:
      'BinEye can’t read {{path}}: its volume doesn’t tell where the file is, so whether it is in a folder agents may use can’t be told. Copy it to a folder on another drive.',
    readOnly:
      'BinEye can’t write {{path}}: agents may only read in the folder {{folder}}. To allow it, open BinEye, Settings, Agents, and set the folder to “Read and write”. Without the app, start the server with --allow-write "{{folder}}".',
    dataFolder:
      'BinEye can’t read {{path}}: it is in BinEye’s own data folder, which agents can never use. Copy the file to another folder.',
    localShare:
      'BinEye can’t read {{path}}: it reaches a drive of this computer through a network share, which agents can’t use. Give the drive’s own path: {{drive}}',
    localShareElsewhere:
      'BinEye can’t read {{path}}: it reaches this computer’s files through a network share, which agents can’t use. Give the file by its path on the drive it is on.',
  },
  source: {
    network:
      '{{name}} is on another computer ({{path}}). Reading it would sign in there, so it isn’t read by itself. Copy it here and set this input to the copy.',
  },
  output: {
    neverReady: 'It waits for a value that never comes.',
    outOfTime: 'The time given with --max-time ran out.',
    failed: 'It didn’t work: {{message}}',
    noValue: '“{{name}}” has no value: {{text}}',
    note: '“{{name}}”: {{text}}',
    at: '{{node}}: {{text}}',
    stopped: '“{{name}}” isn’t complete: {{text}}',
    cut: '“{{name}}”: only the first 64 KB of {{size}} are shown.',
    cutItems: '“{{name}}”: only the first {{count}} items are shown.',
    cutRaw: 'For all of it: --out {{use}} --format raw',
    cutRawId: 'For all of it: --out-id {{use}} --format raw',
    cutList: 'To get all of them, join them in the sheet and ask for that with --format raw',
    notRun: '“{{name}}” wasn’t run: {{text}}',
    // A record with no JSON
    summary: {
      items_one: '{{count}} value',
      items_other: '{{count}} values',
      matches_one: '{{count}} match',
      matches_other: '{{count}} matches',
      noJson:
        'A tree that has no JSON ({{facts}}). Ask for --format json to see what’s known of it.',
    },
    rawOne: '--format raw gives one result, and this would be {{count}}. Choose one with --out.',
    rawFiles:
      'A result written into a file is all its bytes already: --format raw isn’t needed for it.',
    rawChecks:
      'The Checks write nothing to stdout, so --format raw has nothing to give. Leave it out, or name an output with --out.',
    rawType:
      '“{{name}}” has the type {{type}}, which has no bytes of its own. Ask for it as text or json.',
    rawImage:
      '“{{name}}” is a picture, which has no bytes of its own. In the sheet, put Encode image after it for a PNG, or Pixels to bytes for its pixels.',
    rawRecord: '“{{name}}” is a tree that has no JSON, so there are no bytes to give.',
  },
  // A Check's answer, and those of every Check with --checks
  check: {
    passed: 'passed',
    failed: 'failed',
    named: '{{name}} ({{text}})',
    row: '{{row}}: {{why}}',
    summary_one: '{{count}} Check: {{passed}} passed, {{failed}} failed',
    summary_other: '{{count}} Checks: {{passed}} passed, {{failed}} failed',
    failure: '{{sheet}}, {{check}}: {{text}}',
    none: 'The document has no Check.',
  },
  diff: {
    rowsCut: 'Only the first {{count}} lines of differing bytes are shown.',
    // Why a patch of the Diff's own hunks doesn't give B byte for byte: what it ignores, what
    // differs, and the option to change
    notExact:
      'The Diff ignores {{what}}, so this patch doesn’t give B byte for byte: {{found}}. {{advice}}',
    sameNotExact:
      'The Diff finds A and B the same, as it ignores {{what}}, but their bytes differ: {{found}}. {{advice}}',
    notExactAny:
      'The Diff ignores {{what}}, so this patch doesn’t give B byte for byte. {{advice}}',
    tooLarge:
      'The Diff ignores {{what}}, and A and B are too large to compare byte by byte here, so this patch may not give B byte for byte. {{advice}}',
    sameTooLarge:
      'The Diff finds A and B the same, as it ignores {{what}}, and they are too large to compare byte by byte here, so their bytes may differ. {{advice}}',
    sameBom:
      'The Diff finds A and B the same, but their bytes differ: only {{side}} starts with a BOM.',
    text: '{{side}} is in {{encoding}}: this patch is of its text, in UTF-8, not of its bytes.',
    ignored: {
      lineEndings: 'line endings',
      whitespace: 'white space',
      case: 'case',
    },
    found: {
      endings: 'A’s lines end in {{a}} and B’s in {{b}}',
      someEndings: 'some lines of A and B end differently',
      whitespace: 'some lines differ in white space',
      case: 'some lines differ in case',
    },
    turnOn: 'Turn on {{on}} in the Diff to include them.',
    turnOff: 'Turn off {{off}} in the Diff to include them.',
    turnOnOff: 'Turn on {{on}} and turn off {{off}} in the Diff to include them.',
  },
  // A result written into a file
  write: {
    notAllowed:
      'run would write {{file}}, and it writes files only when --allow-writes is given. Nothing was run.',
    exists: 'There is a file at {{file}} already. Add --overwrite to replace it. Nothing was run.',
    isFolder: '{{file}} is a folder. Give the name of a file in it. Nothing was run.',
    noFolder:
      'There is no folder {{folder}} to write {{file}} in, and run doesn’t make folders. Nothing was run.',
    denied: '{{file}} can’t be written. Do you have permission to write there?',
    failed: '{{file}} wasn’t written: the system gave the error {{code}}.',
    locked:
      '{{file}} is in use by another program, such as BinEye with the document open. Close it there, and try again.',
    openInApp: '{{file}} is open in BinEye, so it wasn’t replaced. Close it there, and try again.',
    readOnlyFile:
      '{{file}} is read-only, so it wasn’t replaced. To replace it, take its read-only mark off first.',
    noSpace: 'There isn’t enough room for {{file}}, so none of it was kept.',
    done: '“{{name}}” is written to {{file}} ({{size}}).',
    png: 'The file is a PNG, which its name doesn’t say. Give it a name that ends in .png.',
    type: '“{{name}}” has the type {{type}}, which has no bytes of its own to go into a file. Leave out =FILE to see it as text or json.',
    twice: '“{{name}}” is given two files. Give it one.',
    sameFile: '{{file}} is given to two results. Give each its own file.',
    // The file was checked before the run; something changed it while it ran
    existsNow:
      'A file was put at {{file}} while the run was under way, so the result wasn’t written. Add --overwrite to replace it.',
    noFolderNow:
      'The folder {{folder}} was taken away while the run was under way, so {{file}} wasn’t written.',
    isFolderNow:
      'A folder was put at {{file}} while the run was under way, so the result wasn’t written.',
    readToo:
      '{{file}} is {{what}}, which this run reads: a result can’t be written over it. Write the result to another file.',
    read: {
      document: 'the document',
      input: 'the file given to “{{name}}”',
      inputs: 'the file of --inputs',
      secretsFile: 'the file with the secrets',
      each: 'one of the files of --each',
    },
    noFile: 'There is no file name after the =. Write {{option}} {{name}}=FILE.',
    outside:
      'BinEye can’t write {{file}}: agents have no access to the folder {{folder}}. To allow it, open BinEye, Settings, Agents, and add the folder with “Read and write”. Without the app, start the server with --allow-write "{{folder}}".',
    outsideAllowed:
      'BinEye can’t write {{file}}: it leads out of {{folder}}, the folder agents may use, through a link. Write it in the folder itself.',
    outsideGone:
      'BinEye can’t write {{file}}: {{folder}}, the folder agents may use, isn’t there. If it was moved, allow it where it is now.',
    outsideUnseen:
      'BinEye can’t write {{file}}: it only sees the folders picked in it, and {{folder}} isn’t one of them any more. In BinEye, Settings, Agents, remove the folder and add it again. If that doesn’t help, copy the agent’s setup again there.',
    outsideUnknown:
      'BinEye can’t write {{file}}: its volume doesn’t tell where the folder is, so whether it is one agents may use can’t be told. Write it on another drive.',
    readOnly:
      'BinEye can’t write {{file}}: agents may only read in the folder {{folder}}. To allow it, open BinEye, Settings, Agents, and set the folder to “Read and write”. Without the app, start the server with --allow-write "{{folder}}".',
    dataFolder:
      'BinEye can’t write {{file}}: it is in BinEye’s own data folder, which agents can never use. Write it in another folder.',
    localShare:
      'BinEye can’t write {{file}}: it reaches a drive of this computer through a network share, which agents can’t use. Give the drive’s own path: {{drive}}',
    localShareElsewhere:
      'BinEye can’t write {{file}}: it reaches this computer’s files through a network share, which agents can’t use. Give the file by its path on the drive it goes on.',
    badName:
      'Windows can’t have a file called “{{name}}”: CON, PRN, AUX, NUL, COM1 to COM9 and LPT1 to LPT9 are its devices’ names, with any extension, and a name can’t have a colon or end in a dot or a space. Give the file another name.',
  },
  entropy: {
    blocksCut: 'Only the first {{count}} blocks are shown.',
  },
  // A batch: run --each
  // `ops`
  ops: {
    noneFound: 'No op is found by “{{words}}”.',
    unknownId: 'No op has the id “{{given}}”.',
    nearestIds: 'The nearest: {{ids}}',
    search: 'ops WORDS finds an op by its name.',
    idAndWords: '--id shows one op’s page: give it without words.',
    nodes: 'Other nodes',
    chains: 'Chains of the library',
    // A node of Words' calculator, among BitsMixer's
    ofWords: '{{name}} (Words)',
  },
  batch: {
    needsEach: '--in-each needs --each PATTERN: the files to give the input.',
    needsInEach: '--each needs --in-each NAME: the input each file is given to.',
    raw: '--format raw gives the bytes of one result: a batch gives text or json.',
    stdin: 'A batch’s files are on disk: --each can’t read stdin.',
    oneFile:
      'With --each, “{{name}}” would go into {{file}} for every file: name each one with {name}, as out/{name}.txt.',
    none: 'No file matches {{pattern}}.',
    sameFile:
      '{{file}} would be written for two files, {{a}} and {{b}}: {name} and {ext} don’t tell them apart. Run a batch for each folder, each writing into a folder of its own.',
    driveRelative:
      '{{pattern}} starts in the current folder of drive {{drive}}, which this program doesn’t know. Write {{drive}}/ for the drive’s root, or a full path.',
    line: '{{file}}: {{results}}',
    value: '{{name}} = {{value}}',
    written: '{{name}} → {{file}}',
    failed: '{{name}}: {{text}}',
    passed: 'passed',
    notPassed: 'failed',
    counts_one: '{{count}} file: {{ok}} done, {{failed}} not done, {{left}} left.',
    counts_other: '{{count}} files: {{ok}} done, {{failed}} not done, {{left}} left.',
  },
  // What of a Report only the app's window draws, and what is there in its place
  report: {
    chart: 'The Entropy view of “{{slot}}” is its numbers: the chart is drawn in the app’s window.',
    ownImage:
      'The Image view of “{{slot}}” is the image’s own {{type}}: the app’s window draws it again as PNG.',
    unscaled:
      'The Image view of “{{slot}}” is at its own size: its header doesn’t say it, and only the app’s window reads it from the picture.',
  },
  // What needs the app's window, or another BinEye
  notRun: {
    page: 'only BinEye’s window works out this kind of node, {{title}}. Open the document in BinEye to see it.',
    needs:
      'it needs {{title}}, which only BinEye’s window works out. Open the document in BinEye to see it.',
    newer: 'it was made by a newer BinEye. Update to run it.',
  },
  describe: {
    numberSheet: 'Number sheet',
    inputs: 'Inputs, set with --in NAME=VALUE',
    inputsById: 'Inputs without a name of their own, set with --in-id ID=VALUE',
    secrets: 'Secrets, given with --secret-env NAME or --secrets-file FILE',
    secretsKept:
      'Secrets, given with --secret-env NAME, --secrets-file FILE or, where the document keeps them, --password-env NAME',
    secretsDevice:
      'Secrets, given with --secret-env NAME, --secrets-file FILE or, where this computer keeps them, --device-secrets',
    secretsBoth:
      'Secrets, given with --secret-env NAME, --secrets-file FILE or, where they are kept, --password-env NAME and --device-secrets',
    inDocument: 'in the document',
    onThisComputer: 'on this computer',
    notAllowed:
      'This document isn’t allowed to use the one on this computer: --device-secret {{name}} uses it for one run.',
    variables: 'Variables',
    variablesNote: {
      newer: 'The variables of this document are from a newer BinEye. Update to use them.',
      damaged: 'The variables of this document are damaged.',
      unreadable: 'Some variables of this document can’t be read.',
    },
    outputs: 'Outputs, given with --out NAME',
    outputsById: 'Other outputs, given with --out-id ID',
    notRun: 'Not run here',
    checks: 'Checks, run with --checks',
    none: 'This document has no inputs and no outputs.',
    value: 'Value: {{value}}',
    valueForm: 'Value ({{form}}): {{value}}',
    valueFile: 'Value: the file {{name}}',
    valueSize: 'Value: {{size}}, saved in the document',
    valueNone: 'No value',
    columns: {
      name: 'NAME',
      id: 'ID',
      type: 'TYPE',
      sheet: 'SHEET',
      kind: 'WHAT',
      form: 'READ AS',
      kept: 'KEPT',
      environment: 'ENVIRONMENT',
      inUse: 'IN USE',
      environments: 'ENVIRONMENTS',
      variables: 'VARIABLES',
    },
    types: {
      unknown: 'nothing wired',
    },
  },
} as const;
