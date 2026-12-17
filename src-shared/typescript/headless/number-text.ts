import { ValueProblem, type GivenValue } from './document';
import { readTextFile } from './read-text-file';
import { say } from './texts';

/** No number has more digits: 1,024 bits in base 2, with separators */
const NUMBER_FILE_MAX = 4096;

/** What a number's field gets: what was typed, or a file's text */
export function typedNumber(given: GivenValue): string {
  if ('text' in given) return given.text;
  if (given.size > NUMBER_FILE_MAX)
    throw new ValueProblem(
      say('cli.input.fileProblem', { file: given.called, text: say('cli.input.tooLong') })
    );
  const text = readTextFile(given.file, given.size, NUMBER_FILE_MAX);
  if (text === null)
    throw new ValueProblem(
      say('cli.input.fileProblem', { file: given.called, text: say('cli.input.notText') })
    );
  return text.trim();
}
