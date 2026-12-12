#!/usr/bin/env node
// Writes the two chain scenarios too large to write by hand (src-shared/ops/graphs/): nesting
// past the depth limit (chain-too-deep.json) and an expanded graph past the node limit
// (chain-too-large.json), each beside an instance just inside its limit. Their values are an even
// number of Reverses: the input itself.
//
//   node scripts/bitsmixer/gen-chain-scenarios.mjs
import fs from 'node:fs';
import path from 'node:path';
import { OPS_DIR } from './lib/ops.mjs';

const MAX_DEPTH = 16; // engine/graph.h kChainMaxDepth
const MAX_NODES = 10000; // kChainMaxNodes

const reverse = { type: 'op', op: 'bytes.order.reverse', opVersion: 1 };
const input = { type: 'chainInput', port: 'i1', valueType: 'bytes' };

function write(name, doc) {
  const file = path.join(OPS_DIR, 'graphs', name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  console.log(`${file}: ${fs.statSync(file).size} bytes`);
}

// Depth: d1 holds d2, ... d17 holds a Reverse. An instance of d1 nests 17 deep; one of d2, 16.
{
  const levels = MAX_DEPTH + 1;
  const chains = {};
  for (let k = 1; k <= levels; k++) {
    const last = k === levels;
    chains[`sha256:d${k}`] = {
      id: `ch-d${k}`,
      nodes: last
        ? { i1: input, rev: reverse }
        : { i1: input, c: { type: 'chain', chain: `sha256:d${k + 1}` } },
      wires: [{ from: 'i1.out', to: last ? 'rev.in' : 'c.i1' }],
      outputs: [{ port: 'o1', from: last ? 'rev.out' : 'c.o1', valueType: 'bytes' }],
    };
  }
  const inner16 = 'ok/' + 'c/'.repeat(MAX_DEPTH - 1) + 'rev';
  write('chain-too-deep.json', {
    source: `made by scripts/bitsmixer/gen-chain-scenarios.mjs: chains nested ${levels} deep, past the limit of ${MAX_DEPTH} (bitsmixer-chains.md 3.3), beside ones nested ${MAX_DEPTH} deep; the value is one Reverse of the input`,
    graph: {
      chains,
      nodes: {
        src: { type: 'input', value: { text: 'hello' } },
        deep: { type: 'chain', chain: 'sha256:d1' },
        ok: { type: 'chain', chain: 'sha256:d2' },
      },
      wires: [
        { from: 'src.out', to: 'deep.i1' },
        { from: 'src.out', to: 'ok.i1' },
      ],
    },
    steps: [
      {
        name: `nested ${levels} deep: the instance gives no value`,
        request: { node: 'deep' },
        expect: {
          outcome: 'error',
          error: 'engine.errors.chainTooDeep',
          errorNode: 'deep',
          errorValues: { chain: 'sha256:d1', depth: String(MAX_DEPTH) },
          status: { deep: 'error' },
        },
      },
      {
        name: `nested ${MAX_DEPTH} deep: it runs, its innermost node ${MAX_DEPTH} levels down`,
        request: { node: 'ok' },
        expect: {
          outcome: 'value',
          out: { text: 'olleh' },
          runs: { [inner16]: 1 },
          status: { ok: 'done', [inner16]: 'done' },
        },
      },
    ],
  });
}

// Size: r100 is 100 Reverses in a row; x101 holds 101 instances of it. With the sheet's input and
// an instance of r100 first (in the ids' order), x101's would make 1 + 100 + 10,100 nodes.
{
  const rn = 100;
  const nodes = { i1: input };
  const wires = [];
  for (let k = 1; k <= rn; k++) {
    nodes[`r${k}`] = reverse;
    wires.push({ from: k === 1 ? 'i1.out' : `r${k - 1}.out`, to: `r${k}.in` });
  }
  const xn = 101;
  const xnodes = { i1: input };
  const xwires = [];
  for (let k = 1; k <= xn; k++) {
    xnodes[`c${k}`] = { type: 'chain', chain: 'sha256:r100' };
    xwires.push({ from: 'i1.out', to: `c${k}.i1` });
  }
  const over = 1 + rn + xn * rn;
  if (over <= MAX_NODES || 1 + 2 * rn > MAX_NODES)
    throw new Error('the sizes no longer prove the limit');
  write('chain-too-large.json', {
    source: `made by scripts/bitsmixer/gen-chain-scenarios.mjs: an instance that would expand the sheet to ${over} engine nodes, past the limit of ${MAX_NODES} (bitsmixer-chains.md 3.1), between two that fit; the value is ${rn} Reverses of the input, the input itself`,
    graph: {
      chains: {
        'sha256:r100': {
          nodes,
          wires,
          outputs: [{ port: 'o1', from: `r${rn}.out`, valueType: 'bytes' }],
        },
        'sha256:x101': {
          nodes: xnodes,
          wires: xwires,
          outputs: [{ port: 'o1', from: 'c1.o1', valueType: 'bytes' }],
        },
      },
      nodes: {
        src: { type: 'input', value: { text: 'hello' } },
        a: { type: 'chain', chain: 'sha256:r100' },
        b: { type: 'chain', chain: 'sha256:x101' },
        c: { type: 'chain', chain: 'sha256:r100' },
      },
      wires: [
        { from: 'src.out', to: 'a.i1' },
        { from: 'src.out', to: 'b.i1' },
        { from: 'src.out', to: 'c.i1' },
      ],
    },
    steps: [
      {
        name: 'past the limit: the instance gives no value, with the numbers',
        request: { node: 'b' },
        expect: {
          outcome: 'error',
          error: 'engine.errors.chainTooLarge',
          errorNode: 'b',
          errorValues: { chain: 'sha256:x101', nodes: String(over), limit: String(MAX_NODES) },
          status: { b: 'error' },
        },
      },
      {
        name: 'the instances that fit run: two Reverses, then the content key of the input cuts the rest off',
        requests: [{ node: 'a' }, { node: 'c' }],
        expectEach: [
          { outcome: 'value', out: { text: 'hello' } },
          { outcome: 'value', out: { text: 'hello' } },
        ],
        expect: { runs: { 'a/r1': 1, 'a/r2': 1, [`a/r${rn}`]: 0 }, totalRuns: 2 },
      },
      {
        name: 'the instance before it taken out',
        edit: { removeNode: 'a' },
        expect: {},
      },
      {
        name: `still past the limit alone: 1 + ${xn * rn}`,
        request: { node: 'b' },
        expect: {
          outcome: 'error',
          error: 'engine.errors.chainTooLarge',
          errorValues: {
            chain: 'sha256:x101',
            nodes: String(1 + xn * rn),
            limit: String(MAX_NODES),
          },
        },
      },
    ],
  });
}
