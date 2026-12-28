import { drawEntropyChart, PLOT } from './entropy-chart';

const palette = { axis: '', grid: '', bar: 'bar', barRange: '', selected: '', hover: '' };

const ALL: readonly number[] = Array<number>(256).fill(7);

/** The pixel columns of the plot that have a bar; else every value is there equally often */
function filledColumns(plotW: number, touching: boolean, counts = ALL): Set<number> {
  const filled = new Set<number>();
  const outline: [number, number][] = [];
  const canvas = document.createElement('canvas');
  const drawn = {
    canvas,
    fillStyle: '',
    beginPath: () => void outline.splice(0),
    moveTo: (x: number, y: number) => void outline.push([x, y]),
    lineTo: (x: number, y: number) => void outline.push([x, y]),
    fill() {
      // The steps of one shape: level lines above the plot's foot
      outline.slice(1).forEach(([x, y], k) => {
        const [from, level] = outline[k];
        if (level === y && y < 200 - PLOT.bottom)
          for (let at = from; at < x; at++) filled.add(at - PLOT.left);
      });
    },
    stroke: jest.fn(),
    fillText: jest.fn(),
    fillRect(x: number, _y: number, width: number) {
      for (let k = 0; k < width; k++) filled.add(x + k - PLOT.left);
    },
  };
  const context: unknown = drawn;
  const chart = { width: plotW + PLOT.left + PLOT.right, height: 200, mode: 'frequency' } as const;
  drawEntropyChart(
    context as CanvasRenderingContext2D,
    {
      ...chart,
      ...{ values: [], count: 0, total: 0, selected: null, axisEnd: '' },
      counts,
      touching,
    },
    null,
    palette
  );
  return filled;
}

describe('the Frequency graph’s bars', () => {
  it.each([256, 300, 522, 700])(
    'leave no gap in a histogram that has every value, %i pixels wide',
    plotW => {
      expect(filledColumns(plotW, true).size).toBe(plotW);
    }
  );

  it('leave the gap of a value that is missing', () => {
    const but100 = ALL.map((count, value) => (value === 100 ? 0 : count));
    const filled = filledColumns(512, true, but100);
    expect(filled.size).toBe(510);
    expect([199, 200, 201, 202].map(x => filled.has(x))).toEqual([true, false, false, true]);
  });

  it('stand apart where each has room for it, and as before for bytes', () => {
    expect(filledColumns(1024, true).size).toBe(1024 - 256);
    expect(filledColumns(1024, false).size).toBe(1024 - 256);
    // Every bar that is 3 pixels wide in place of 2
    expect(filledColumns(522, false).size).toBe(522 - 10);
  });
});
