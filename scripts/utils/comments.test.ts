/**
 * @jest-environment node
 *
 * The comment reader behind check-comments.mjs: a task reference in a comment is found in every
 * language the check reads; the same words in a string, a URL, an identifier or JSX text are not.
 * And the code without its comments, which the proofs compare, keeps everything else.
 */
import {
  codeWithoutComments,
  commentsOf,
  sameCode,
  syntaxOf,
  taskReferences,
  taskReferencesInPage,
} from './comments';

const refs = (text: string, file: string) => {
  const syntax = syntaxOf(file);
  if (!syntax) throw new Error(`no syntax for ${file}`);
  return taskReferences(text, syntax, file).map(f => [f.line, f.match.toLowerCase()]);
};

describe('syntaxOf', () => {
  it.each([
    ['a.ts', 'ts'],
    ['a.tsx', 'ts'],
    ['a.mjs', 'ts'],
    ['a.cjs', 'ts'],
    ['a.cpp', 'c'],
    ['a.h', 'c'],
    ['a.inc', 'c'],
    ['a.mm', 'c'],
    ['version.rc.in', 'c'],
    ['a.scss', 'css'],
    ['a.py', 'python'],
    ['CMakeLists.txt', 'cmake'],
    ['dir/x.cmake', 'cmake'],
    ['x.cmake.in', 'cmake'],
    ['.github/workflows/a.yml', 'hash'],
    ['a.sh', 'hash'],
    ['public/.htaccess', 'hash'],
    ['sign.ps1', 'powershell'],
  ])('%s is %s', (file, syntax) => expect(syntaxOf(file)).toBe(syntax));

  it.each(['a.json', 'a.md', 'notes.txt', 'a.png'])('%s is none', file =>
    expect(syntaxOf(file)).toBeNull()
  );
});

describe('the references it flags', () => {
  it('in TS line and block comments, JSDoc and JSX comments', () => {
    const text = [
      '// the store (task 12)',
      'const a = 1; /* Task 160 fix 1 */',
      '/**',
      ' * the first (tasks 157–161)',
      ' */',
      'const b = <div>{/* task #7 */}</div>;',
    ].join('\n');
    expect(refs(text, 'a.tsx')).toEqual([
      [1, 'task 12'],
      [2, 'task 160'],
      [4, 'tasks 157'],
      [6, 'task 7'],
    ]);
  });

  it('a reference wrapped from one comment line to the next, at the line it starts on', () => {
    const text = ['// the first one (task', '// 160): said so', 'const a = 1;'].join('\n');
    expect(refs(text, 'a.ts')).toEqual([[1, 'task 160']]);
    const block = ['/*', ' * the first one (task', ' * 160)', ' */'].join('\n');
    expect(refs(block, 'a.cpp')).toEqual([[2, 'task 160']]);
  });

  it('in C and C++, after code and in a block comment', () => {
    const text = ['int a = 0; // task 3', '/* Task 4 */ int b;', "char c = '\"'; // task 5"].join(
      '\n'
    );
    expect(refs(text, 'a.cpp')).toEqual([
      [1, 'task 3'],
      [2, 'task 4'],
      [3, 'task 5'],
    ]);
  });

  it('in SCSS', () => {
    expect(refs('.a { color: red; } // task 9\n/* task 10 */', 'a.scss')).toEqual([
      [1, 'task 9'],
      [2, 'task 10'],
    ]);
  });

  it('in Python, a # comment and a docstring', () => {
    const text = [
      '"""The oracle (task 140)."""',
      'x = 1  # task 141',
      'def f():',
      '    """Task 142: f"""',
    ].join('\n');
    expect(refs(text, 'a.py')).toEqual([
      [1, 'task 140'],
      [2, 'task 141'],
      [4, 'task 142'],
    ]);
  });

  it('in CMake, YAML, shell and PowerShell', () => {
    expect(refs('set(A 1) # task 1\n#[[ task 2 ]]', 'CMakeLists.txt')).toEqual([
      [1, 'task 1'],
      [2, 'task 2'],
    ]);
    expect(refs('jobs:\n  a: 1 # task 3\n  # task 4', 'a.yml')).toEqual([
      [2, 'task 3'],
      [3, 'task 4'],
    ]);
    expect(refs('echo hi # task 5', 'a.sh')).toEqual([[1, 'task 5']]);
    expect(refs('$a = 1 # task 6\n<# task 7 #>', 'a.ps1')).toEqual([
      [1, 'task 6'],
      [2, 'task 7'],
    ]);
  });

  it('a lettered task and a dash', () => {
    expect(refs('// the amount control (task T3), task-12', 'a.ts')).toEqual([
      [1, 'task t3'],
      [1, 'task-12'],
    ]);
  });
});

describe('a page of the documentation', () => {
  const page = (text: string) =>
    taskReferencesInPage(text).map(f => [f.line, f.match.toLowerCase()]);

  it('its prose, headings, links, tables and code', () => {
    const text = [
      '## Twin sockets (task 165)',
      '',
      'See [below](#twin-sockets-task-165). **Task 12:** a build before task 13 fix 1.',
      '| `a` | since tasks 14–16 |',
      '```',
      'ports.ts   the ports (task 17)',
      '```',
    ].join('\n');
    expect(page(text)).toEqual([
      [1, 'task 165'],
      [3, 'task-165'],
      [3, 'task 12'],
      [3, 'task 13'],
      [4, 'tasks 14'],
      [6, 'task 17'],
    ]);
  });

  it('one wrapped over two lines, in a quote and in bold, with CRLF', () => {
    expect(page('one\r\nthe first (task\r\n  160)\r\n')).toEqual([[2, 'task 160']]);
    expect(page('> the first (task\n> 161)')).toEqual([[1, 'task 161']]);
    expect(page('the first, task **162**')).toEqual([[1, 'task 162']]);
  });

  it('not the word alone, a number alone, or a longer word', () => {
    expect(page('A guide is for a task.\n\n2 GiB, a multitasking PC 3, step 4')).toEqual([]);
  });
});

describe('what it leaves', () => {
  it('strings, template literals, regular expressions and JSX text in TS', () => {
    const text = [
      'const a = \'task 12\'; const b = "task 13";',
      'const c = `// task 14 ${a}`;',
      'const d = /task 15/;',
      'const e = <p>// task 16, don’t</p>;',
      "it('reads it (task 17)', () => {});",
    ].join('\n');
    expect(refs(text, 'a.tsx')).toEqual([]);
  });

  it('a URL and an identifier', () => {
    const text = [
      "const url = 'https://example.com/task 12';",
      'const task12 = 1; const tasks = [task12];',
      '// https://example.com/a/b and a multitasking reader',
    ].join('\n');
    expect(refs(text, 'a.ts')).toEqual([]);
  });

  it('strings, raw strings, char literals and digit separators in C++', () => {
    const text = [
      'const char* a = "task 12 // not a comment";',
      'auto b = R"x(task 13 /* no */)x";',
      "char c = '/'; int d = 1'000'000; // fine",
      'auto e = u8"task 14";',
    ].join('\n');
    expect(refs(text, 'a.cpp')).toEqual([]);
    expect(commentsOf(text, 'c').map(c => c.text)).toEqual(['// fine']);
  });

  it('url() and strings in SCSS', () => {
    const text = ".a { background: url(http://x/task 1.png); content: '// task 2'; }";
    expect(refs(text, 'a.scss')).toEqual([]);
  });

  it('strings in Python: a value, not a docstring, and # inside a string', () => {
    const text = [
      'SOURCE = ("Made for task 133: Python\'s struct"',
      '          "# task 134")',
      'x = """task 135"""',
    ].join('\n');
    expect(refs(text, 'a.py')).toEqual([]);
  });

  it('quoted strings and # inside a word in YAML, shell, CMake and PowerShell', () => {
    expect(refs("a: 'task 1 # no'\nb: c#d task 2", 'a.yml')).toEqual([]);
    expect(refs('message(STATUS "task 3 # no")', 'CMakeLists.txt')).toEqual([]);
    expect(refs('$a = "task 4 # no"', 'a.ps1')).toEqual([]);
  });

  it('a number with no "task" before it, and a fix round alone', () => {
    expect(refs('// 64 MiB in 129 rounds (fix 1)', 'a.ts')).toEqual([]);
  });
});

describe('codeWithoutComments', () => {
  it('TS: the same for code whose comments differ, and not for code that differs', () => {
    const a = '// one\nconst a = 1; /* two */\n';
    const b = '/** three */\nconst a = 1;\n';
    const c = 'const a = 2;\n';
    expect(codeWithoutComments(a, 'ts')).toBe(codeWithoutComments(b, 'ts'));
    expect(codeWithoutComments(a, 'ts')).not.toBe(codeWithoutComments(c, 'ts'));
  });

  it('C++: the tokens, comments left out, strings whole', () => {
    expect(
      codeWithoutComments('int a = 1; // x\n/* y */ auto s = "a // b";', 'c').split('\n')
    ).toEqual(['int', 'a', '=', '1', ';', 'auto', 's', '=', '"a // b"', ';']);
  });

  it('Python: docstrings and comments left out', () => {
    expect(codeWithoutComments('"""doc"""\nx = 1  # c\n', 'python')).toBe(
      codeWithoutComments('"""other doc"""\nx = 1\n', 'python')
    );
  });
});

// check-version-bump.mjs: an op's .cpp counts as changed only when its code did
describe('sameCode (C++)', () => {
  const op = [
    '// Reverse: the bytes back to front',
    'int run(int n) {',
    '    /* the count */',
    '    const char* name = "reverse";',
    '    auto help = R"x(a" // b)x";',
    '    return n + 1; // one more',
    '}',
  ].join('\n');
  const same = (after: string) => sameCode(op, after, 'c', 'op.cpp');

  it('a comment-only change is the same code', () => {
    const after = op
      .replace('// Reverse: the bytes back to front', '// Reverse: the last byte first')
      .replace('/* the count */', '/* how many */')
      .replace('// one more', '');
    expect(same(after)).toBe(true);
  });

  it('a code change is not', () => {
    expect(same(op.replace('n + 1', 'n + 2'))).toBe(false);
  });

  it('a change inside a string literal is not', () => {
    expect(same(op.replace('"reverse"', '"reversed"'))).toBe(false);
  });

  it('a change inside a raw string is not, even where it reads like a comment', () => {
    // Without raw strings, `"x(a"` would be a string and `// b)x";` a comment
    expect(same(op.replace('a" // b)x', 'a" // c)x'))).toBe(false);
  });

  it('a file added or removed is a change', () => {
    expect(sameCode(null, op, 'c')).toBe(false);
    expect(sameCode(op, null, 'c')).toBe(false);
  });
});
