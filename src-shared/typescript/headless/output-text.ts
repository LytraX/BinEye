/** Results as text for people: the values to stdout, and what there is to say of them to stderr */
import { imageText } from '../tools/bitsmixer/image-text';
import { formatSize } from '../utils/format-size';
import {
  printJson,
  type CheckRowOutcome,
  type PictureFacts,
  type RecordSummary,
  type RunError,
  type RunOutput,
} from './output';
import { quotedName } from './names';
import { listWords, say } from './texts';

function summaryText({ format, textSize, items, matches }: RecordSummary): string {
  const facts = [
    format,
    textSize === undefined ? undefined : formatSize(textSize),
    items === undefined ? undefined : say('cli.output.summary.items', { count: items }),
    matches === undefined ? undefined : say('cli.output.summary.matches', { count: matches }),
  ];
  return facts.filter(Boolean).join(', ');
}

function isPicture(item: unknown): item is PictureFacts {
  return typeof item === 'object' && item !== null && 'width' in item && 'format' in item;
}

function pictureText(picture: PictureFacts): string {
  return imageText({ ...picture, leftOut: picture.leftOver }, 'after');
}

function itemText(item: unknown): string {
  if (isPicture(item)) return pictureText(item);
  return typeof item === 'string' ? item : String(item);
}

/** A Check's row that didn't pass, as a line: its name or its words, and why */
export function checkRowText({ name, text, reason }: CheckRowOutcome): string {
  const row = name ? say('cli.check.named', { name, text }) : text;
  return reason ? say('cli.check.row', { row, why: reason }) : row;
}

/** A result's value as text; null for one that has none */
export function valueText(output: RunOutput): string | null {
  const { text, hex, number, bool, record, items, type, shown, picture } = output;
  if (shown !== undefined) return shown;
  if (items) return items.map(itemText).join('\n');
  if (record) return printJson(record);
  if (text !== undefined) return text;
  if (picture) return pictureText(picture);
  if (number !== undefined) return String(number);
  if (bool !== undefined) return String(bool);
  // A number this build can't read has its bytes
  return type === undefined ? null : (hex ?? null);
}

/** `Name: value`, and a value of several lines under its name */
export function namedValue(name: string, value: string): string {
  const lines = value.split(/\r\n|[\r\n]/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines.length > 1
    ? `${name}:\n${lines.map(line => (line ? `  ${line}` : '')).join('\n')}\n`
    : `${name}: ${lines[0]}\n`;
}

/** An error's sentence, after the node that has it where that isn't the result itself */
export function errorSentence(error: RunError, output: RunOutput): string {
  const { text = error.key, node, nodeTitle, cause } = error;
  const own = node === undefined || node === output.id || nodeTitle === undefined;
  const said =
    own || text.startsWith(nodeTitle) ? text : say('cli.output.at', { node: nodeTitle, text });
  return cause ? `${said}. ${errorSentence(cause, output)}` : said;
}

/** What there is to say of a result beside its value, a line each; `raw` is how to ask for its bytes */
export function notesOn(name: string, output: RunOutput, raw: string): string[] {
  const { error, stoppedAt, cut, items, size, summary, note, inPage = [], covered } = output;
  const lines: string[] = [];
  if (covered)
    lines.push(
      say('cli.secrets.covered', {
        name,
        count: covered.length,
        names: listWords(covered),
        use: quotedName(name),
      })
    );
  if (note) lines.push(say('cli.output.note', { name, text: note }));
  for (const text of inPage) lines.push(say('cli.output.note', { name, text }));
  // A file that wasn't written: the result has its value
  if (error?.key.startsWith('cli.write.')) lines.push(error.text ?? error.key);
  else if (error)
    lines.push(say('cli.output.noValue', { name, text: errorSentence(error, output) }));
  if (stoppedAt) {
    const { nodeTitle, text } = stoppedAt;
    lines.push(
      say('cli.output.stopped', {
        name,
        text: nodeTitle ? say('cli.output.at', { node: nodeTitle, text }) : text,
      })
    );
  }
  if (summary)
    lines.push(
      say('cli.output.noValue', {
        name,
        text: say('cli.output.summary.noJson', { facts: summaryText(summary) }),
      })
    );
  if (cut)
    lines.push(
      items
        ? `${say('cli.output.cutItems', { name, count: items.length })} ${say('cli.output.cutList')}`
        : `${say('cli.output.cut', { name, size: formatSize(size ?? 0) })} ${raw}`
    );
  return lines;
}
