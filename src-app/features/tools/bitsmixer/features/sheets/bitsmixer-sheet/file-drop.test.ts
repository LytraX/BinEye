import { DROP_GAP, DROP_STEP, planDrop } from './file-drop';

const input = { x: 100, y: 200, width: 600, height: 150 };

describe('files dropped on the sheet', () => {
  it('one file on an Input loads into it; no File node', () => {
    expect(planDrop(['a.txt'], { x: 300, y: 250 }, input)).toEqual({
      load: 'a.txt',
      fileNodes: [],
    });
  });

  it('several on an Input: the first loads, the others make File nodes beside it', () => {
    expect(planDrop(['a', 'b', 'c'], { x: 300, y: 250 }, input)).toEqual({
      load: 'a',
      fileNodes: [
        { file: 'b', at: { x: 700 + DROP_GAP, y: 200 } },
        { file: 'c', at: { x: 700 + DROP_GAP, y: 200 + DROP_STEP } },
      ],
    });
  });

  it('on the sheet or another node: a File node for each, where they were dropped', () => {
    expect(planDrop(['a', 'b'], { x: 300, y: 250 }, null)).toEqual({
      load: null,
      fileNodes: [
        { file: 'a', at: { x: 260, y: 238 } },
        { file: 'b', at: { x: 260, y: 238 + DROP_STEP } },
      ],
    });
  });
});
