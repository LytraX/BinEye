/**
 * What each op carries for its documentation (ENGINE.md, "An op's examples"): every public op has an
 * examples.json of one to four examples, each with its caption in texts.en.json, and nothing else
 * than the examples has a caption. check-op-docs.mjs runs it on src-shared/ops with its allowlist;
 * op-docs.test.ts runs it on fixtures.
 *
 * The allowlist holds the public ops that existed without examples when the check came. It may only
 * shrink: an op on it that has examples, or an id on it that isn't a public op, is a problem, and so
 * is a list out of order or with an id twice.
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
   * captions and its place on the allowlist aren't checked
   */
  broken?: boolean;
}

/** The problems of the op folders under `opsDir`; empty when every rule holds */
export function checkOpDocs(opsDir: string, allowlist: readonly string[]): string[] {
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
        problems.push(`${rel}/${file}: ${(e as Error).message}`);
        return null;
      }
    };
    const spec = read('op.json') as { id?: unknown; version?: unknown; internal?: unknown } | null;
    if (!spec || typeof spec.id !== 'string') {
      if (spec) problems.push(`${rel}/op.json: no id`);
      continue;
    }
    const texts = read('texts.en.json') as { examples?: Record<string, string> } | null;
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
    } else if (!folder.internal && !allowlist.includes(folder.id)) {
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

  const publicOps = new Map(folders.filter(f => !f.internal).map(f => [f.id, f]));
  const hasFile = (f: Folder) => fs.existsSync(path.join(opsDir, f.rel, 'examples.json'));
  allowlist.forEach((id, k) => {
    if (k > 0 && allowlist[k - 1] >= id) {
      problems.push(
        allowlist[k - 1] === id
          ? `the allowlist has ${id} twice`
          : `the allowlist isn't sorted: ${id} comes after ${allowlist[k - 1]}`
      );
    }
    const op = publicOps.get(id);
    if (!op) problems.push(`the allowlist names ${id}, which isn't a public op: take it off`);
    else if (!op.broken && hasFile(op)) problems.push(`${id} has examples: take it off the allowlist`);
  });
  return problems;
}
