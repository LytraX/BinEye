/**
 * @jest-environment node
 *
 * The words for the errors' values. What a guide may not have, and the links, are tried by
 * check.mjs itself at each run: Jest can't load the Markdown packages.
 */
import { errorWordProblems } from './check-site';

const values = { 'bytes.an.op': ['a', 'offset'], 'bytes.other.op': ['offset'] };

it('a short name needs words, the op’s own or the shared ones', () => {
  expect(errorWordProblems(values, { slots: {}, opSlots: {} })).toEqual([
    expect.stringMatching(/^bytes\.an\.op: the error value "a" has no words/),
  ]);
  expect(errorWordProblems(values, { slots: { a: 'size of A' }, opSlots: {} })).toEqual([]);
  expect(
    errorWordProblems(values, { slots: {}, opSlots: { 'bytes.an.op': { a: 'size of A' } } })
  ).toEqual([]);
});

it('an op’s own word for a value it no longer has is a problem', () => {
  const opSlots = { 'bytes.an.op': { a: 'size of A' }, 'bytes.other.op': { a: 'x', offset: 'y' } };
  expect(errorWordProblems(values, { slots: {}, opSlots })).toEqual([
    expect.stringMatching(/^bytes\.other\.op: no error of it has a value "a"/),
  ]);
  expect(errorWordProblems(values, { slots: { a: 'x' }, opSlots: { gone: { a: 'x' } } })).toEqual([
    expect.stringMatching(/^gone: no error of it has a value "a"/),
  ]);
});
