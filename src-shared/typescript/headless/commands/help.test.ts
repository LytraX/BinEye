/**
 * @jest-environment node
 */
import { say } from '../texts';
import { runProgram } from '../test-documents';
import { COMMON_OPTIONS } from './command';
import { COMMANDS } from './index';
import { parseCommandLine } from './parse';

/** The help as one line: a sentence may be on several */
const flat = (text: string) => text.replace(/\s+/g, ' ');

describe.each(COMMANDS.map(command => ({ name: command.name, command })))(
  'the help of $name',
  ({ name, command }) => {
    it('says all that the command declares', async () => {
      const { stdout, stderr, exitCode } = await runProgram({}, [name, '--help']);
      expect(exitCode).toBe(0);
      expect(stderr).toBe('');
      const help = flat(stdout);
      expect(help).toContain(flat(say(command.summary)));
      for (const option of command.options) {
        const value = option.value ? ` ${say(option.value)}` : '';
        expect(help).toContain(`--${option.name}${value} ${say(option.help)}`);
        for (const choice of option.choices ?? []) expect(help).toContain(choice);
      }
      for (const note of command.notes) expect(help).toContain(say(note));
      for (const example of command.examples) expect(help).toContain(`bineye-cli ${example.line}`);
      expect(help).not.toMatch(/\{\{|cli\./);
    });

    it('fits in 80 columns, but for a command line to copy', async () => {
      const { stdout } = await runProgram({}, [name, '--help']);
      const long = stdout.split('\n').filter(line => line.length > 80);
      expect(long.filter(line => !line.startsWith('    bineye-cli '))).toEqual([]);
    });

    it('has examples that are understood', () => {
      for (const { line } of command.examples) {
        const words = line.replace(/ > .*/, '').split(' ');
        expect(parseCommandLine(COMMANDS, words)).toMatchObject({ kind: 'run', command: { name } });
      }
    });

    it('declares no option twice, nor one that every command has', () => {
      const names = [...command.options, ...COMMON_OPTIONS].map(option => option.name);
      expect(new Set(names).size).toBe(names.length);
    });
  }
);

it('lists every command, also when no command was given', async () => {
  const asked = await runProgram({}, ['--help']);
  expect(asked.exitCode).toBe(0);
  for (const { name, summary } of COMMANDS)
    expect(flat(asked.stdout)).toContain(`${name} ${flat(say(summary))}`);
  for (const words of [[], ['-h']])
    expect(await runProgram({}, words)).toMatchObject({
      exitCode: 0,
      stdout: asked.stdout,
      stderr: '',
    });
  // An empty text, as an unset variable in quotes gives, is no command
  expect(await runProgram({}, [''])).toMatchObject({ exitCode: 2, stdout: '' });
});

it('prints the version', async () => {
  expect(await runProgram({}, ['--version'])).toMatchObject({
    exitCode: 0,
    stdout: 'BinEye dev\n',
  });
});
