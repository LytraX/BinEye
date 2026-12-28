import { drawEntropyChart, PLOT } from './entropy-chart';

const palette = { axis: '', grid: '', bar: 'bar', barRange: '', selected: '', hover: '' };

/** The pixel columns of the plot that have a bar, with every value there equally often */
function filledColumns(plotW: number, touching: boolean): Set<number> {
  const filled = new Set<number>();
  const canvas = document.createElement('canvas');
  const drawn = {
    canvas,
    fillStyle: '',
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    lineTo: jest.fn(),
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
      counts: Array<number>(256).fill(7),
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

  it('stand apart where each has room for it, and as before for bytes', () => {
    expect(filledColumns(1024, true).size).toBe(1024 - 256);
    expect(filledColumns(1024, false).size).toBe(1024 - 256);
    // Every bar that is 3 pixels wide in place of 2
    expect(filledColumns(522, false).size).toBe(522 - 10);
  });
});
