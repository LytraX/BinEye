/**
 * @jest-environment node
 *
 * The look of the pills on an edit box's edge is the edge's alone (_edge-frame.scss): a stylesheet
 * that gives a pill or one of its items a box of its own (a radius, padding, a height) or paints a
 * background on hover would make that pill drift from Words' number input. This finds every class
 * an edge item gets (the `className` of each pill and item the edge component exports, and of a
 * `ChoiceChip` drawn `inPill`, in every component) and checks the compiled rules that style them.
 * A control is outside it only by not being an edge item: a choice chip's own button, a row's
 * buttons.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { compile } from 'sass-embedded';
import { parse } from 'postcss-scss';
import * as edgeModule from './edge-frame';

const ROOT = resolve(__dirname, '../../../..');
const APP = join(ROOT, 'src-app');
// The edge component's exports that a pill or an item is drawn with, and those that draw the frame
// around the edit box (its border, the strip the pill sits in, the corner button)
const ITEM_TAGS = ['EdgePill', 'EdgeChip', 'EdgeValue'];
const FRAME_TAGS = ['EdgeFrame', 'EdgeStrip', 'EdgeCorner'];
/**
 * Every component the edge exports, read from the module whatever the export's form: a named one
 * (capitalised) by its name, a default one by its component's
 */
const EDGE_EXPORTS = Object.entries(edgeModule as Record<string, unknown>).flatMap(
  ([name, value]) =>
    name === 'default' ? [componentName(value)] : /^[A-Z]/.test(name) ? [name] : []
);
function componentName(value: unknown): string {
  const c = value as { displayName?: string; name?: string; render?: { name?: string } };
  return c.displayName ?? c.render?.name ?? c.name ?? 'default';
}
// A `ChoiceChip` drawn `inPill` is the edge's dropdown item; drawn alone, its own button
const CHOICE_CHIP = 'ChoiceChip';

// The look a pill's ground or an item can't set: the edge's mixins own them (an item's weight
// too: the pill's text is one weight, as in Words' number input)
const BOX =
  /^(border-radius|border-.*-radius|padding(-.*)?|height|min-height|line-height|font-weight|font-size)$/;
const HOVER_GROUND = /^background(-color|-image)?$/;

/** The aliases `tsconfig.json` maps, longest first */
const ALIASES: [string, string][] = (() => {
  const text = readFileSync(join(ROOT, 'tsconfig.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const paths = JSON.parse(text).compilerOptions.paths as Record<string, string[]>;
  return Object.entries(paths)
    .filter(([key]) => key.endsWith('/*'))
    .map(([key, [to]]) => [key.slice(0, -1), join(ROOT, to.slice(0, -1))] as [string, string])
    .sort((a, b) => b[0].length - a[0].length);
})();

function resolveImport(from: string, spec: string): string {
  if (spec.startsWith('.')) return resolve(dirname(from), spec);
  const alias = ALIASES.find(([key]) => spec.startsWith(key));
  if (!alias) throw new Error(`No alias for ${spec} in ${from}`);
  return join(alias[1], spec.slice(alias[0].length));
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(path);
  }
  return out;
}

/**
 * The text of each JSX opening tag of an edge item: up to its `>` outside braces; braces in a
 * string or a comment not counted (a template literal's `${…}` is code again)
 */
function openingTags(code: string): string[] {
  return tagsNamed(code, [...ITEM_TAGS, CHOICE_CHIP]).filter(
    tag => !tag.startsWith(`<${CHOICE_CHIP}`) || /\binPill\b/.test(tag)
  );
}

function tagsNamed(code: string, names: string[]): string[] {
  const out: string[] = [];
  const start = new RegExp(`<(${names.join('|')})\\b`, 'g');
  for (let m = start.exec(code); m; m = start.exec(code)) {
    // Each open brace's kind: code, or a template literal's slot (closing it resumes the literal)
    const stack: ('code' | 'slot')[] = [];
    let quote: string | null = null;
    let i = m.index + m[0].length;
    for (; i < code.length; i++) {
      const c = code[i];
      if (quote) {
        if (c === '\\') i++;
        else if (quote === '`' && c === '$' && code[i + 1] === '{') {
          stack.push('slot');
          quote = null;
          i++;
        } else if (c === quote) quote = null;
      } else if (c === '/' && code[i + 1] === '/') i = code.indexOf('\n', i);
      else if (c === '/' && code[i + 1] === '*') i = code.indexOf('*/', i) + 1;
      else if (c === "'" || c === '"' || c === '`') quote = c;
      else if (c === '{') stack.push('code');
      else if (c === '}') {
        if (stack.pop() === 'slot') quote = '`';
      } else if (c === '>' && stack.length === 0 && code[i - 1] !== '=') break;
    }
    out.push(code.slice(m.index, i));
  }
  return out;
}

interface Used {
  /** A class name, or a prefix of the names a template literal picks (`chip_${tone}`) */
  name: string;
  prefix: boolean;
  where: string;
}

/** The components that draw an edge item, and the borrowed items each row control was found with */
const edgeUsers: string[] = [];
const borrowedFound: Record<string, string[]> = {};

/** Each stylesheet's classes given to a pill or an item */
function pillClasses(): Map<string, Used[]> {
  const byFile = new Map<string, Used[]>();
  for (const file of sources(APP)) {
    const code = readFileSync(file, 'utf8');
    const tags = openingTags(code);
    if (!tags.length) continue;
    const where = relative(ROOT, file).replace(/\\/g, '/');
    edgeUsers.push(where);
    const sheets = new Map<string, string>();
    for (const m of code.matchAll(/import\s+(\w+)\s+from\s+'([^']+\.module\.scss)'/g))
      sheets.set(m[1], resolveImport(file, m[2]));
    const add = (sheet: string, name: string, prefix: boolean) => {
      if (!prefix && BORROWED[where]?.includes(name)) {
        (borrowedFound[where] ??= []).push(name);
        return;
      }
      const list = byFile.get(sheet) ?? [];
      list.push({ name, prefix, where });
      byFile.set(sheet, list);
    };
    for (const tag of tags) {
      const at = tag.indexOf('className=');
      if (at < 0) continue;
      const value = tag.slice(at);
      for (const m of value.matchAll(/\b(\w+)\.(\w+)\b/g)) {
        const sheet = sheets.get(m[1]);
        if (sheet) add(sheet, m[2], false);
      }
      for (const m of value.matchAll(/\b(\w+)\[`(\w+)\$\{/g)) {
        const sheet = sheets.get(m[1]);
        if (sheet) add(sheet, m[2], true);
      }
    }
  }
  return byFile;
}

/** The classes of a selector's subject (its last compound) */
function subjectClasses(selector: string): string[] {
  const parts = selector.trim().split(/\s*[\s>+~]\s*/);
  const last = parts[parts.length - 1].replace(/:not\([^)]*\)/g, '');
  return [...last.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
}

// Every component that draws an edge item: the edit boxes whose edge carries a pill, and the items
// they put in it (a field's chips and length, a choice chip `inPill`)
const EDGE_USERS = [
  'src-app/features/tools/bitsmixer/features/check/choice-chip.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/date-pattern-field.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/integer-input.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/param-action.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/param-row.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/template-editor.tsx',
  'src-app/features/tools/bitsmixer/features/request/request-editor.tsx',
  'src-app/features/tools/bitsmixer/features/request/slot-text.tsx',
  'src-app/features/tools/bitsmixer/features/secrets/secret-node.tsx',
  'src-app/features/tools/bitsmixer/features/tree-builder/tree-row.tsx',
  'src-app/features/tools/bitsmixer/features/tree/row-parts.tsx',
  'src-app/ui/controls/bytes-field/bytes-field.tsx',
  'src-app/ui/controls/compact-number/compact-number-input/compact-number-input.tsx',
  'src-app/ui/controls/compact-number/compact-number-view/compact-number-view.tsx',
  'src-app/ui/controls/edge-field/edge-field.tsx',
  'src-app/ui/controls/paste-field/paste-field.tsx',
  'src-app/ui/controls/text-field/text-field.tsx',
];
// A row's controls drawn as edge chips for their behaviour (a switch, a pressed state, a reason's
// hover), with a box of their own: an edited row's buttons and its switch, the Tree's per-item
// toggle. Named one by one: any other item in these files is checked
const BORROWED: Record<string, string[]> = {
  'src-app/features/tools/bitsmixer/features/tree-builder/tree-row.tsx': ['perItem'],
  'src-app/features/tools/bitsmixer/features/tree/row-parts.tsx': ['button', 'switch'],
};
// Controls with looks of their own, never edge items: a choice chip's own button, a check's terms,
// a slot's rules, a pin's type
const ROW_CONTROLS = [
  'src-app/features/tools/bitsmixer/features/check/against-chip.tsx',
  'src-app/features/tools/bitsmixer/features/check/check-monitor-node.tsx',
  'src-app/features/tools/bitsmixer/features/check/check-row.tsx',
  'src-app/features/tools/bitsmixer/features/check/is-chip.tsx',
  'src-app/features/tools/bitsmixer/features/check/typed-editor.tsx',
  'src-app/features/tools/bitsmixer/features/check/what-chip.tsx',
  'src-app/features/tools/bitsmixer/features/nodes/template-slots.tsx',
  'src-app/features/tools/bitsmixer/features/tree/pins-section/path-field.tsx',
  'src-app/features/tools/bitsmixer/features/tree/pins-section/pin-row.tsx',
  'src-app/features/tools/bitsmixer/features/tree/pins-section/pins-section.tsx',
  'src-app/features/tools/bitsmixer/features/tree/pins-section/type-chip.tsx',
];

describe("the pills' stylesheets", () => {
  const used = pillClasses();

  it('knows every component the edge exports as an item or a part of the frame', () => {
    expect([...EDGE_EXPORTS].sort()).toEqual([...ITEM_TAGS, ...FRAME_TAGS].sort());
  });

  it('finds exactly the components that draw an edge item, and no row control among them', () => {
    expect([...edgeUsers].sort()).toEqual([...EDGE_USERS].sort());
    for (const row of ROW_CONTROLS) expect(edgeUsers).not.toContain(row);
  });

  it('finds each borrowed item it lets keep a box of its own', () => {
    for (const [where, names] of Object.entries(BORROWED))
      expect([...new Set(borrowedFound[where])].sort()).toEqual([...names].sort());
  });

  it('give no pill or item a box of its own, nor a ground on hover', () => {
    const problems: string[] = [];
    for (const [sheet, list] of used) {
      if (sheet.endsWith(join('edge-frame', 'edge-frame.module.scss'))) continue;
      const css = compile(sheet, { loadPaths: [join(APP, 'styles')] }).css;
      const hits = (cls: string) =>
        list.find(u => (u.prefix ? cls.startsWith(u.name) : cls === u.name));
      parse(css).walkRules(rule => {
        for (const selector of rule.selectors) {
          const owner = subjectClasses(selector).map(hits).find(Boolean);
          if (!owner) continue;
          const hover = /:hover/.test(selector);
          rule.walkDecls(decl => {
            if (BOX.test(decl.prop) || (hover && HOVER_GROUND.test(decl.prop)))
              problems.push(
                `${relative(ROOT, sheet)}: ${selector} sets ${decl.prop} (.${owner.name} in ${owner.where})`
              );
          });
        }
      });
    }
    expect(problems).toEqual([]);
  });
});
