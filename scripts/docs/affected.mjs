#!/usr/bin/env node
// What a change to an op or a node may make untrue, for a person to read again: the guides that name
// it, and the examples that run it. It judges nothing (docs/en/architecture/LIFECYCLE.md).
//
//   node scripts/docs/affected.mjs                        # the ops changed on this branch
//   node scripts/docs/affected.mjs --base v4.3.0          # ... since another commit
//   node scripts/docs/affected.mjs text.encoding.decode   # an op, by its id
//   node scripts/docs/affected.mjs bitsmixer/monitor.hex operation.add   # nodes, by their page's id
//
// A node has to be named: its code is spread over folders that don't say which node they are for.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  changedCode,
  codeReader,
  git,
  includedSharedFiles,
  isCommit,
  opFolder,
  SHARED_LIB,
  textsAt,
} from '../bitsmixer/lib/changes.mjs';
import { loadOps } from '../bitsmixer/lib/ops.mjs';
import { REPO } from '../utils/repo.mjs';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';

const GUIDES = 'docs/en/guides';
const START_EXAMPLES = 'src-app/features/examples/library';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { base: { type: 'string' } },
});

const read = file => fs.readFileSync(path.join(REPO, file), 'utf8');
const filesUnder = (dir, name) =>
  fs
    .readdirSync(path.join(REPO, dir), { recursive: true })
    .map(file => `${dir}/${file.replaceAll('\\', '/')}`)
    .filter(file => name.test(file))
    .sort();

function branchBase() {
  const master = ['origin/master', 'master'].find(isCommit);
  if (!master) throw new Error('no master here: name a commit with --base');
  return git(['merge-base', 'HEAD', master]).out.trim();
}

/** The ops whose folder or shared code changed, each with the files */
function changedOps(ops, base) {
  const changed = changedCode(base, ['src-shared/ops', SHARED_LIB]);
  const code = codeReader();
  const found = new Map();
  for (const op of ops) {
    const own = `${opFolder(op)}/`;
    const shared = new Set(includedSharedFiles(op, REPO, code));
    const files = changed.filter(
      f => (f.startsWith(own) && !f.startsWith(`${own}vectors/`)) || shared.has(f)
    );
    if (files.length)
      found.set(
        op.spec.id,
        files.map(f => (f.startsWith(own) ? f.slice(own.length) : f))
      );
  }
  return found;
}

/** The id of a document's node, as its page has it */
function nodeId(node, tool) {
  if (node.op) return node.op;
  if (node.type === 'number' && node.refId) return 'number.link';
  const kind = node[`${node.type}Type`] ?? node.operation;
  const id = kind ? `${node.type}.${kind}` : node.type;
  return tool === 'bitsmixer' ? `bitsmixer/${id}` : id;
}

/** The documents of the start screen that have each node, by its id */
function startExamples() {
  const found = new Map();
  for (const file of filesUnder(START_EXAMPLES, /\/document\.json$/)) {
    const { tool, sheets } = JSON.parse(read(file));
    const ids = new Set(sheets.flatMap(({ nodes = [] }) => nodes.map(node => nodeId(node, tool))));
    for (const id of ids) found.set(id, [...(found.get(id) ?? []), path.dirname(file)]);
  }
  return found;
}

/** The lines of the guides that name `id`, as `file:line` */
function guideLines(id) {
  const names = new Set([id, `words/${id}`, id.replace(/^operation\./, '')]);
  // A guide leaves the tool out when only one of them has the node
  const bare = id.replace(/^bitsmixer\//, '');
  if (!pageOf.has(bare)) names.add(bare);
  return filesUnder(GUIDES, /\.mdx$/).flatMap(file =>
    read(file)
      .split('\n')
      .flatMap((line, i) =>
        [...line.matchAll(/<\w+ (?:id|op)="([^"]+)"/g)].some(([, named]) => names.has(named))
          ? [`${file}:${i + 1}`]
          : []
      )
  );
}

/**
 * The lines of the guides that quote one of the op's errors, as it reads now or read at `base`: a
 * guide shows an error where a wire or a node gives it, without a word of the op
 */
function quotedErrors(op, base) {
  const file = `${opFolder(op)}/texts.en.json`;
  const before = base ? textsAt(base, [file]).get(file) : null;
  const texts = [read(file), before].filter(Boolean).flatMap(text => {
    const { errors = {} } = JSON.parse(text);
    return Object.values(errors);
  });
  const patterns = [...new Set(texts)]
    // One that is mostly its values would find every line
    .filter(text => text.replace(/\{\{\w+\}\}/g, '').length >= 12)
    .map(text => {
      const parts = text.split(/\{\{\w+\}\}/).map(RegExp.escape);
      // A long line of a guide goes on in the next one
      return new RegExp(parts.join('[^*]{1,60}?').replace(/ |\\x20/g, '\\s+'), 'g');
    });
  return filesUnder(GUIDES, /\.mdx$/).flatMap(guide => {
    const text = read(guide);
    const lines = patterns.flatMap(pattern =>
      [...text.matchAll(pattern)].map(({ index }) => text.slice(0, index).split('\n').length)
    );
    return [...new Set(lines)].map(line => `${guide}:${line}`);
  });
}

const picturesOf = guides =>
  [...new Set(guides.map(at => at.replace(/:\d+$/, '')))].flatMap(file =>
    [...read(file).matchAll(/<Picture src="([^"]+)"/g)].map(
      ([, src]) => `${path.posix.dirname(file)}/${src}`
    )
  );

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { pages } = await loadSite();
const pageOf = new Map(
  pages
    .filter(p => p.kind === 'op' || p.kind === 'node')
    .map(p => [
      p.address.includes('/bitsmixer/nodes/') ? `bitsmixer/${p.search.id}` : p.search.id,
      p.address,
    ])
);
const ops = loadOps();
const base = values.base ?? (positionals.length ? null : branchBase());
if (base && !isCommit(base)) throw new Error(`${base} is no commit here`);
const changed = base ? changedOps(ops, base) : new Map();
const onStart = startExamples();

const show = (title, lines) => {
  if (lines.length) console.log(`  ${title}\n${lines.map(line => `    ${line}`).join('\n')}`);
};

const asked = positionals.length
  ? positionals.map(id => id.replace(/^words\//, ''))
  : [...changed.keys()];
for (const id of asked) {
  const op = ops.find(({ spec }) => spec.id === id);
  const address = pageOf.get(id);
  if (!op && !address) throw new Error(`no op or node ${id}`);
  console.log(`${id}  ${address ?? '(internal: no page)'}`);
  show('changed', changed.get(id) ?? []);
  const guides = guideLines(id);
  const quotes = op ? quotedErrors(op, base) : [];
  show('guides that name it: read them again', guides);
  show('guides that quote its errors', quotes);
  show('their pictures', picturesOf([...guides, ...quotes]));
  show(
    "other ops' examples that run it",
    ops
      .filter(other => other.spec.id !== id)
      .flatMap(other => {
        const file = `${opFolder(other)}/examples.json`;
        if (!fs.existsSync(path.join(REPO, file))) return [];
        return JSON.parse(read(file))
          .examples.filter(({ graph }) => Object.values(graph.nodes).some(n => n.op === id))
          .map(example => `${other.spec.id} / ${example.id}`);
      })
  );
  show("the start screen's examples with it", onStart.get(id) ?? []);
}
if (!asked.length) console.log('no op changed');
