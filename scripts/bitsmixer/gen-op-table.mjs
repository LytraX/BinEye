#!/usr/bin/env node
// Generates the engine's op table from every op.json (bitsmixer-nodes.md 3.1), into the build
// output: CMake runs it at build time, and nothing it writes is committed.
//
//   node scripts/bitsmixer/gen-op-table.mjs --out <dir> [--ops <dir>] [--exclude id,id]
//
// Writes:
//   <out>/bm_ops_gen.h      one namespace per op (bineye::bitsmixer::ops::<id with underscores>):
//                           its id, a typed Params struct and readParams(), its port indices, its
//                           error ids (from texts.en.json: an op can only throw what its texts
//                           name), make()
//   <out>/bm_ops_table.cpp  bineye::bitsmixer::opTable(): every op's spec, and the readParams() bodies
import fs from 'node:fs';
import path from 'node:path';
import {
  cppName,
  findOpDirs,
  intOfSpec,
  literalBytes,
  loadOps,
  OPS_DIR,
  writeIfChanged,
} from './lib/ops.mjs';
import { FORMAT_READ_ID, formatReadParts, loadFormats } from './lib/formats.mjs';
import { formatReadStale } from './lib/format-read.mjs';

const formatVersions = new Map(loadFormats().map(f => [f.id, f.version]));

const args = process.argv.slice(2);
const arg = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = arg('--out');
if (!out) {
  console.error('usage: gen-op-table.mjs --out <dir> [--ops <dir>] [--exclude id,id]');
  process.exit(2);
}
const opsDir = path.resolve(arg('--ops') ?? OPS_DIR);
const exclude = (arg('--exclude') ?? '').split(',').filter(Boolean);

const VALUE_TYPE = {
  bytes: 'Bytes',
  text: 'Text',
  number: 'Number',
  bool: 'Bool',
  record: 'Record',
  list: 'List',
  image: 'Image',
};
const PARAM_TYPE = {
  enum: 'Enum',
  bool: 'Bool',
  int: 'Int',
  bytes: 'Bytes',
  text: 'Text',
  number: 'Number',
  range: 'Range',
  regex: 'Regex',
  encoding: 'Encoding',
};
const SHAPE = {
  streaming: 'Streaming',
  windowed: 'Windowed',
  whole: 'Whole',
  iterative: 'Iterative',
  effect: 'Effect',
};
const PURITY = { pure: 'Pure', seeded: 'Seeded', effect: 'Effect' };
const CPP_FIELD = {
  bool: 'bool',
  int: 'int64_t',
  number: 'double',
  bytes: 'std::vector<uint8_t>',
  text: 'std::string',
  regex: 'std::string',
  encoding: 'std::string',
  range: 'std::string',
};

const pascal = s => s[0].toUpperCase() + s.slice(1);
const str = s => JSON.stringify(s); // a C++ string literal for plain ASCII ids
const fail = msg => {
  console.error(`gen-op-table: ${msg}`);
  process.exit(1);
};
const IDENT = /^[a-z][a-zA-Z0-9]*$/;
// i18next's plural suffixes (English uses _one; the others for languages that need them)
const PLURAL = /_(zero|one|two|few|many|other)$/;
// An enum value or a parameter's field that's a C++ keyword gets an underscore (Query's itemType
// `bool`: ItemType::bool_; the Tree node's `template`: Params::template_)
const KEYWORDS = new Set([
  // C++'s alternative tokens (the Math ops' AND, OR, XOR, NOT)
  'and',
  'and_eq',
  'bitand',
  'bitor',
  'compl',
  'not',
  'not_eq',
  'or',
  'or_eq',
  'xor',
  'xor_eq',
  'auto',
  'bool',
  'char',
  'class',
  'default',
  'delete',
  'double',
  'enum',
  'false',
  'float',
  'int',
  'long',
  'new',
  'short',
  'signed',
  'true',
  'template',
  'union',
  'unsigned',
  'void',
]);
const enumName = v => (KEYWORDS.has(v) ? `${v}_` : v);

// A Constraint aggregate: {lenSet, lenMin, lenMax, multipleOf}
function constraint(c) {
  if (!c) return '{}';
  let set = [];
  let min = -1;
  let max = -1;
  if (Array.isArray(c.len)) set = c.len;
  else if (typeof c.len === 'number') set = [c.len];
  else if (c.len) {
    if (c.len.min !== undefined) min = c.len.min;
    if (c.len.max !== undefined) max = c.len.max;
  }
  return `{{${set.join(', ')}}, ${min}, ${max}, ${c.multipleOf ?? 0}}`;
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/**
 * An int parameter's range, exact: op.json's min and max (a number, or past 2^53 a
 * string as documents write integers), int64's where absent; `wide` when it passes INT64_MAX (the
 * value is then a uint64_t, from a min that is never negative)
 */
function intRange(p, rel) {
  const lo = p.min === undefined ? INT64_MIN : intOfSpec(p.min, `${rel}: ${p.id}'s min`);
  const hi = p.max === undefined ? INT64_MAX : intOfSpec(p.max, `${rel}: ${p.id}'s max`);
  const wide = hi > INT64_MAX;
  if (wide && lo < 0n) fail(`${rel}: ${p.id}: a range past 2^63 - 1 can't take negatives`);
  if (hi > 2n ** 64n - 1n || lo < INT64_MIN) fail(`${rel}: ${p.id}: past 64 bits`);
  return { lo, hi, wide };
}

/** A C++ integer literal of an int64_t or a uint64_t */
function intLiteral(v, unsigned) {
  if (unsigned) return `UINT64_C(${v})`;
  if (v === INT64_MIN) return 'INT64_MIN';
  return `INT64_C(${v})`;
}

function defaultValue(p, rel) {
  switch (p.type) {
    case 'bool':
      return `v.b = ${p.default ? 'true' : 'false'};`;
    case 'int': {
      const d = intOfSpec(p.default, `${rel}: ${p.id}'s default`);
      const { wide } = intRange(p, rel);
      return `v.i = static_cast<int64_t>(${intLiteral(d, wide)}); v.d = ${Number(d)}.0;`;
    }
    case 'number':
      return `v.d = ${p.default};`;
    case 'bytes': {
      const b = [...literalBytes(p.default)];
      return `v.bytes = {${b.map(x => `0x${x.toString(16).padStart(2, '0')}`).join(', ')}};`;
    }
    default:
      return `v.s = ${str(String(p.default))};`;
  }
}

const ops = loadOps(opsDir, { exclude });
// Read format's list of formats is generated from the descriptions: a stale copy stops the build
{
  const reader = ops.find(o => o.spec.id === FORMAT_READ_ID);
  if (reader) {
    // Every op's, the excluded ones' too
    const owned = new Set(
      findOpDirs(opsDir)
        .map(dir => JSON.parse(fs.readFileSync(path.join(dir, 'op.json'), 'utf8')))
        .filter(spec => spec.id !== FORMAT_READ_ID)
        .flatMap(spec => spec.formats ?? [])
    );
    const why = formatReadStale(reader.spec, reader.texts, formatReadParts(owned));
    if (why) {
      console.error(
        `gen-op-table: ${reader.rel}: ${why}; run node scripts/bitsmixer/gen-format-read.mjs`
      );
      process.exit(1);
    }
  }
}
let header = `// Generated by scripts/bitsmixer/gen-op-table.mjs from src-shared/ops/**/op.json. Don't edit.
#pragma once
#include "engine/op_spec.h"
#include "engine/params.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace bineye::bitsmixer::ops {
`;
let table = `// Generated by scripts/bitsmixer/gen-op-table.mjs from src-shared/ops/**/op.json. Don't edit.
#include "bm_ops_gen.h"

#include "engine/op.h"

#include <algorithm>
#include <array>
#include <string_view>

namespace bineye::bitsmixer {

namespace {

// Allocate stable slots with no op metadata. Each loader initializes its own slot once.
std::vector<OpSpec>& specs() {
    static std::vector<OpSpec> table(${ops.length});
    return table;
}
`;
let readers = '';

for (const [index, { rel, spec, texts }] of ops.entries()) {
  const ns = cppName(spec.id);
  for (const p of [...spec.inputs, ...spec.outputs, ...spec.params]) {
    if (!IDENT.test(p.id)) fail(`${rel}: "${p.id}" isn't a C++ identifier`);
  }
  // An error's plural forms (i18next's "<name>_one" beside "<name>", the page's choice by the
  // error's `count` value) are texts of that error, not errors of their own
  const all = Object.keys(texts.errors ?? {});
  const errors = all.filter(e => !PLURAL.test(e));
  for (const e of all) {
    const base = e.replace(PLURAL, '');
    if (e !== base && !errors.includes(base)) fail(`${rel}: "${e}" has no error "${base}"`);
  }
  for (const e of errors) if (!IDENT.test(e)) fail(`${rel}: the error "${e}" isn't an identifier`);

  header += `\n// ${spec.id} (src-shared/ops/${rel})\nnamespace ${ns} {\n`;
  header += `inline constexpr const char* kId = ${str(spec.id)};\n`;
  header += `inline constexpr int kVersion = ${spec.version};\n`;
  header += `namespace inputs {\n${spec.inputs.map((p, i) => `inline constexpr size_t ${p.id} = ${i};\n`).join('')}}\n`;
  header += `namespace outputs {\n${spec.outputs.map((p, i) => `inline constexpr size_t ${p.id} = ${i};\n`).join('')}}\n`;
  header += `namespace errors {\n${errors.map(e => `inline constexpr ErrorId ${e}{${str(e)}, false};\n`).join('')}}\n`;
  for (const p of spec.params) {
    if (p.type === 'enum') {
      for (const v of p.values) if (!IDENT.test(v)) fail(`${rel}: "${v}" isn't an identifier`);
      header += `enum class ${pascal(p.id)} : uint8_t { ${p.values.map(enumName).join(', ')} };\n`;
    }
  }
  header += `struct Params {\n`;
  for (const p of spec.params) {
    // An int past INT64_MAX is a uint64_t
    const type =
      p.type === 'enum'
        ? pascal(p.id)
        : p.type === 'int' && intRange(p, rel).wide
          ? 'uint64_t'
          : CPP_FIELD[p.type];
    header += `    ${type} ${enumName(p.id)}{};\n`;
  }
  header += `};\nParams readParams(const ParamSet& set);\nstd::unique_ptr<Op> make();\n}  // namespace ${ns}\n`;

  readers += `\nops::${ns}::Params ops::${ns}::readParams(const ParamSet& set) {\n    Params p;\n`;
  if (!spec.params.length) readers += `    (void)set;\n`;
  spec.params.forEach((p, i) => {
    if (p.type === 'enum')
      readers += `    p.${enumName(p.id)} = static_cast<${pascal(p.id)}>(set.enumIndex(${i}));\n`;
    else if (p.type === 'bool') readers += `    p.${enumName(p.id)} = set.at(${i}).b;\n`;
    else if (p.type === 'int' && intRange(p, rel).wide)
      readers += `    p.${enumName(p.id)} = static_cast<uint64_t>(set.at(${i}).i);\n`;
    else if (p.type === 'int') readers += `    p.${enumName(p.id)} = set.at(${i}).i;\n`;
    else if (p.type === 'number') readers += `    p.${enumName(p.id)} = set.at(${i}).d;\n`;
    else if (p.type === 'bytes') readers += `    p.${enumName(p.id)} = set.at(${i}).bytes;\n`;
    else readers += `    p.${enumName(p.id)} = set.at(${i}).s;\n`;
  });
  readers += `    return p;\n}\n`;

  // A port: its id, type, optional, constraint, accepts; a list port's items; an
  // output's typeOf (an input's index) and itemParam (an enum parameter's index); an input's
  // absentWhenFailed; an output's internal and apart, with the parameters that run doesn't read. A
  // variadic input is expanded by loadOps (lib/ops.mjs)
  const types = ts => `{${(ts ?? []).map(t => `ValueType::${VALUE_TYPE[t]}`).join(', ')}}`;
  const apart = p => {
    if (!p.apart) return '';
    const without = (p.apart.without ?? []).map(id => spec.params.findIndex(q => q.id === id));
    if (without.includes(-1)) fail(`${rel}: apart names an unknown parameter`);
    return `, true, {${without.join(', ')}}`;
  };
  // A port's initializer; with `id` in place of its own (a run's, below)
  const port = (p, id = str(p.id)) => {
    const typeOf = p.typeOf === undefined ? -1 : spec.inputs.findIndex(q => q.id === p.typeOf);
    if (p.typeOf !== undefined && typeOf < 0) fail(`${rel}: typeOf names an unknown input`);
    const itemParam =
      p.itemParam === undefined ? -1 : spec.params.findIndex(q => q.id === p.itemParam);
    if (p.itemParam !== undefined && itemParam < 0)
      fail(`${rel}: itemParam names an unknown parameter`);
    return `{${id}, ValueType::${VALUE_TYPE[p.type]}, ${p.optional ? 'true' : 'false'}, ${constraint(p.constraint)}, ${types(p.accepts)}, ${types(p.items)}, ${typeOf}, ${itemParam}, ${p.absentWhenFailed ? 'true' : 'false'}, ${p.internal ? 'true' : 'false'}${apart(p)}}`;
  };
  const ports = list => list.map(p => port(p)).join(', ');
  // A long run of numbered ports alike but for their ids (a variadic input expanded: the Tree
  // node's slot1 .. slot256) is written as a loop, not one initializer each, which would cost the
  // WebAssembly build tens of kilobytes. Without such a run the ports are one initializer list,
  // as they always were
  const kRun = 8;
  const runs = list => {
    const out = [];
    for (let i = 0; i < list.length; ) {
      const m = /^(.*?)(\d+)$/.exec(list[i].id);
      let j = i + 1;
      if (m) {
        const same = q => port({ ...q, id: '' }) === port({ ...list[i], id: '' });
        while (
          j < list.length &&
          list[j].id === `${m[1]}${Number(m[2]) + (j - i)}` &&
          same(list[j])
        )
          ++j;
      }
      if (m && j - i >= kRun) {
        out.push({ run: true, p: list[i], base: m[1], from: Number(m[2]), count: j - i });
      } else {
        out.push({ run: false, p: list[i] });
        j = i + 1;
      }
      i = j;
    }
    return out;
  };
  const portsOf = (field, list) => {
    const rs = runs(list);
    if (!rs.some(r => r.run)) return `        s.${field} = {${ports(list)}};\n`;
    let code = `        s.${field}.reserve(${list.length});\n`;
    for (const r of rs) {
      if (!r.run) {
        code += `        s.${field}.push_back(PortSpec${port(r.p)});\n`;
        continue;
      }
      code += `        for (int k = ${r.from}; k < ${r.from + r.count}; ++k)\n`;
      code += `            s.${field}.push_back(PortSpec${port(r.p, `${str(r.base)} + std::to_string(k)`)});\n`;
    }
    return code;
  };
  const os = spec.outputSize;
  let outputSize;
  if (os.same) outputSize = `s.outputSize.kind = OutputSize::Kind::Same;`;
  else if (os.ratio)
    outputSize = `s.outputSize.kind = OutputSize::Kind::Ratio; s.outputSize.num = ${os.ratio[0]}; s.outputSize.den = ${os.ratio[1]};`;
  else if (os.fixed !== undefined)
    outputSize = `s.outputSize.kind = OutputSize::Kind::Fixed; s.outputSize.fixed = ${os.fixed};`;
  else outputSize = `s.outputSize.kind = OutputSize::Kind::Unknown;`;
  if (os.exact) outputSize += ` s.outputSize.exact = true;`;

  table += `\nconst OpSpec& load_${ns}() {\n    static const OpSpec& spec = []() -> const OpSpec& {\n        OpSpec s;\n`;
  table += `        s.id = ${str(spec.id)};\n        s.version = ${spec.version};\n        s.paramsVersion = ${spec.paramsVersion};\n`;
  table += portsOf('inputs', spec.inputs) + portsOf('outputs', spec.outputs);
  for (const p of spec.params) {
    table += `        {\n            ParamSpec p;\n            p.id = ${str(p.id)};\n            p.type = ParamType::${PARAM_TYPE[p.type]};\n`;
    if (p.values) table += `            p.values = {${p.values.map(str).join(', ')}};\n`;
    table += `            ParamValue& v = p.defaultValue;\n            ${defaultValue(p, rel)}\n`;
    if (p.type === 'int') {
      // Exact; the doubles too, for what reads a range as a number
      const { lo, hi, wide } = intRange(p, rel);
      if (p.min !== undefined)
        table += `            p.hasMin = true;\n            p.min = ${Number(lo)}.0;\n`;
      if (p.max !== undefined)
        table += `            p.hasMax = true;\n            p.max = ${Number(hi)}.0;\n`;
      table += `            p.imin = ${intLiteral(lo, false)};\n`;
      if (wide)
        table += `            p.uintRange = true;\n            p.umax = ${intLiteral(hi, true)};\n`;
      else table += `            p.imax = ${intLiteral(hi, false)};\n`;
    } else {
      if (p.min !== undefined)
        table += `            p.hasMin = true;\n            p.min = ${p.min};\n`;
      if (p.max !== undefined)
        table += `            p.hasMax = true;\n            p.max = ${p.max};\n`;
    }
    if (p.constraint) table += `            p.constraint = ${constraint(p.constraint)};\n`;
    // A JSON parameter read as its canonical text (its cache key too)
    if (p.canonical === 'json') table += `            p.canonicalJson = true;\n`;
    if (p.port) {
      table += `            p.wirable = true;\n            p.portType = ValueType::${VALUE_TYPE[p.port.type]};\n`;
      table += `            p.portConstraint = ${constraint(p.port.constraint)};\n`;
      if (p.port.accepts) table += `            p.portAccepts = ${types(p.port.accepts)};\n`;
    }
    if (p.visibleWhen) {
      // Hidden unless another parameter has a value: the cache key drops it while hidden (3.3)
      const on = spec.params.findIndex(q => q.id === p.visibleWhen.param);
      if (on < 0) fail(`${rel}: "${p.id}" is visible when an unknown parameter is set`);
      // `equals`, or each of `in`
      const all = 'in' in p.visibleWhen ? p.visibleWhen.in : [p.visibleWhen.equals];
      table += `            p.visibleParam = ${on};\n`;
      for (const eq of all) {
        const field =
          typeof eq === 'boolean'
            ? `w.b = ${eq};`
            : typeof eq === 'number'
              ? `w.d = ${eq}; w.i = ${Math.trunc(eq)};`
              : `w.s = ${str(eq)};`;
        table += `            { ParamValue w; ${field} p.visibleIn.push_back(std::move(w)); }\n`;
      }
    }
    table += `            s.params.push_back(std::move(p));\n        }\n`;
  }
  table += `        s.shape = Shape::${SHAPE[spec.shape]};\n        s.seekable = ${spec.seekable};\n        ${outputSize}\n`;
  if (spec.passThrough) {
    // Bypass's pair of ports (bitsmixer-nodes.md 2.10); without it the engine infers one
    const from = spec.inputs.findIndex(p => p.id === spec.passThrough.from);
    const to = spec.outputs.findIndex(p => p.id === spec.passThrough.to);
    if (from < 0 || to < 0) fail(`${rel}: passThrough names an unknown port`);
    table += `        s.passFrom = ${from};\n        s.passTo = ${to};\n`;
  }
  const lim = spec.limits ?? {};
  if (lim.maxInput) table += `        s.maxInput = ${lim.maxInput};\n`;
  if (lim.outputBudget?.ratio)
    table += `        s.outputBudgetRatio = ${lim.outputBudget.ratio};\n`;
  if (lim.outputBudget?.absolute !== undefined)
    table += `        s.outputBudgetAbsolute = ${lim.outputBudget.absolute};\n`;
  table += `        s.native = ${spec.engines.native};\n        s.wasm = ${spec.engines.wasm};\n`;
  table += `        s.purity = Purity::${PURITY[spec.purity]};\n`;
  table += `        s.failsOnInput = ${spec.failsOnInput ? 'true' : 'false'};\n`;
  // The format descriptions it runs, with their versions: part of its cache key
  if (spec.formats) {
    const words = spec.formats.map(id => {
      const v = formatVersions.get(id);
      if (!v) throw new Error(`${spec.id}: formats: no src-shared/formats/${id}.bmf`);
      return `${id}@${v}`;
    });
    table += `        s.formats = ${str(words.join(','))};\n`;
  }
  if (spec.skipItems) {
    // Run per item: an item's own error leaves it out while this parameter has this value
    const k = spec.params.findIndex(q => q.id === spec.skipItems.param);
    if (k < 0) fail(`${rel}: skipItems names an unknown parameter`);
    table += `        s.skipParam = ${k};\n        s.skipEquals = ${str(String(spec.skipItems.equals))};\n`;
  }
  // An enum parameter's values that turn a rule on (seekableWhen, holdOutput)
  const whenOf = (what, rule) => {
    const k = spec.params.findIndex(q => q.id === rule.param);
    if (k < 0 || spec.params[k].type !== 'enum') fail(`${rel}: ${what} names no enum parameter`);
    let mask = 0n;
    for (const v of rule.in) {
      const at = spec.params[k].values.indexOf(v);
      if (at < 0 || at >= 64) fail(`${rel}: ${what}: "${v}" isn't a value of ${rule.param}`);
      mask |= 1n << BigInt(at);
    }
    return { k, mask: `0x${mask.toString(16)}ull` };
  };
  if (spec.seekableWhen) {
    if (!spec.seekable) fail(`${rel}: seekableWhen on an op that isn't seekable`);
    const w = whenOf('seekableWhen', spec.seekableWhen);
    table += `        s.seekParam = ${w.k};\n        s.seekMask = ${w.mask};\n`;
  }
  if (spec.holdOutput) {
    if (spec.shape !== 'streaming') fail(`${rel}: holdOutput on an op that isn't streaming`);
    table += `        s.holds = true;\n`;
    if (spec.holdOutput.param) {
      const w = whenOf('holdOutput', spec.holdOutput);
      table += `        s.holdParam = ${w.k};\n        s.holdMask = ${w.mask};\n`;
    }
  }
  table += `        s.errors = {${errors.map(str).join(', ')}};\n`;
  table += `        s.make = &ops::${ns}::make;\n        return specs()[${index}] = std::move(s);\n    }();\n    return spec;\n}\n`;
}

header += `\n}  // namespace bineye::bitsmixer::ops\n`;
const index = ops.map(({ spec }) => spec.id).sort();
table += `
struct OpEntry {
    std::string_view id;
    const OpSpec& (*load)();
};

constexpr std::array<OpEntry, ${index.length}> opIndex{{
${index.map(id => `    {ops::${cppName(id)}::kId, &load_${cppName(id)}},`).join('\n')}
}};

}  // namespace

const std::vector<OpSpec>& opTable() {
    // Full enumeration is explicit. Keep its original order and the same objects findOp returns.
    static const auto& table = []() -> const std::vector<OpSpec>& {
        for (const auto& e : opIndex) e.load();
        return specs();
    }();
    return table;
}

const OpSpec* findOp(const std::string& id) {
    const auto e = std::lower_bound(opIndex.begin(), opIndex.end(), id,
                                    [](const OpEntry& entry, std::string_view key) {
                                        return entry.id < key;
                                    });
    return e != opIndex.end() && e->id == id ? &e->load() : nullptr;
}
${readers}
}  // namespace bineye::bitsmixer
`;

const changed = [
  writeIfChanged(path.join(out, 'bm_ops_gen.h'), header),
  writeIfChanged(path.join(out, 'bm_ops_table.cpp'), table),
].some(Boolean);
console.log(`gen-op-table: ${ops.length} ops${changed ? '' : ' (unchanged)'}`);
