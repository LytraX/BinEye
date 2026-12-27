/**
 * What each op carries for its documentation (ENGINE.md, "An op's examples"): every public op has an
 * examples.json of one to four examples, each with its caption in texts.en.json, and nothing else
 * than the examples has a caption. check-op-docs.mjs runs it on src-shared/ops;
 * op-docs.test.ts runs it on fixtures.
 */
import fs from 'node:fs';
import path from 'node:path';
import { findOpDirs } from '../../../src-shared/typescript/tools/bitsmixer/op-folders';
import {
  checkOpExamples,
  opExamplesSchema,
  type OpExamples,
} from '../../../src-shared/typescript/tools/bitsmixer/op-spec';

interface Folder {
  rel: string;
  id: string;
  version: number;
  internal: boolean;
  captions: Record<string, string>;
  examples?: OpExamples;
  /**
   * Its examples.json isn't JSON or doesn't fit the schema: that problem is said once, and its
   * captions aren't checked
   */
  broken?: boolean;
}

/**
 * Where a text has a control character: the app and the documentation would show it as it is, and a
 * terminal may act on it. A line break is a text's own
 */
export function controlCharacters(value: unknown, at = ''): string[] {
  if (typeof value === 'string')
    return [...value].some(c => (c < ' ' && c !== '\n') || c === '\u007f') ? [at] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => controlCharacters(v, `${at}[${i}]`));
  if (typeof value === 'object' && value !== null)
    return Object.entries(value).flatMap(([k, v]) => controlCharacters(v, at ? `${at}.${k}` : k));
  return [];
}

/** The problems of the op folders under `opsDir`; empty when every rule holds */
export function checkOpDocs(opsDir: string): string[] {
  const problems: string[] = [];
  const folders: Folder[] = [];
  for (const dir of findOpDirs(opsDir)) {
    const rel = path.relative(opsDir, dir).split(path.sep).join('/');
    const read = (file: string): unknown => {
      const p = path.join(dir, file);
      if (!fs.existsSync(p)) return undefined;
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch (e) {
        const { message } = e as Error;
        problems.push(`${rel}/${file}: ${message}`);
        return null;
      }
    };
    const spec = read('op.json') as { id?: unknown; version?: unknown; internal?: unknown } | null;
    if (!spec || typeof spec.id !== 'string') {
      if (spec) problems.push(`${rel}/op.json: no id`);
      continue;
    }
    const texts = read('texts.en.json') as { examples?: Record<string, string> } | null;
    for (const file of fs.readdirSync(dir).filter(name => /^texts\..+\.json$/.test(name)))
      for (const at of controlCharacters(read(file)))
        problems.push(`${rel}/${file}: ${at} has a control character`);
    const folder: Folder = {
      rel,
      id: spec.id,
      version: typeof spec.version === 'number' ? spec.version : 1,
      internal: spec.internal === true,
      captions: texts?.examples ?? {},
    };
    const raw = read('examples.json');
    if (raw !== undefined && raw !== null) {
      const parsed = opExamplesSchema.safeParse(raw);
      if (parsed.success) folder.examples = parsed.data;
      else {
        folder.broken = true;
        for (const issue of parsed.error.issues) {
          problems.push(
            `${rel}/examples.json: ${issue.path.join('.') || '(root)'}: ${issue.message}`
          );
        }
      }
    } else if (raw === null) {
      folder.broken = true;
    } else if (!folder.internal) {
      problems.push(
        `${rel}: ${folder.id} is a public op without an examples.json (one to four examples)`
      );
    }
    folders.push(folder);
  }

  const versions = new Map(folders.map(f => [f.id, f.version]));
  for (const f of folders) {
    if (f.examples) {
      problems.push(
        ...checkOpExamples({ id: f.id }, { examples: f.captions }, f.examples, versions).map(
          p => `${f.rel}: ${p}`
        )
      );
    } else if (!f.broken) {
      for (const id of Object.keys(f.captions)) {
        problems.push(`${f.rel}: the caption examples.${id} has no example`);
      }
    }
  }
  return problems;
}
