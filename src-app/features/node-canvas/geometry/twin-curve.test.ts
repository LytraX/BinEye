/**
 * Twin sockets in the curve: a twin end's handle runs along its own axis, its length a share of the
 * vertical distance with the same proportion and cap; every other end is drawn by the usual rule.
 */
import { getCurvedPath, getCurveMidpoint, twinAngle } from '@shared/domain/wire-curve';
import { socketOfPortId, twinPortId } from '@shared/domain/ports';

describe('a twin socket in the curve', () => {
  it('measures a twin end along the vertical distance', () => {
    // an output's twin (down) to an input's twin (up), 40 across and 200 down: handles of 100
    expect(
      getCurvedPath(
        { x: 0, y: 0, angle: 90, twin: true },
        { x: 40, y: 200, angle: 270, twin: true }
      )
    ).toBe('M 0 0 C 0 100, 40 100, 40 200');
    // the cap holds as for the horizontal rule
    expect(
      getCurvedPath({ x: 0, y: 0, angle: 90, twin: true }, { x: 0, y: 600, angle: 270, twin: true })
    ).toBe('M 0 0 C 0 100, 0 500, 0 600');
  });

  it('keeps a side end on the horizontal rule when the other end is a twin', () => {
    // a side output (right) to a twin input (up): 300 across, 100 down
    expect(
      getCurvedPath({ x: 0, y: 0, angle: 0 }, { x: 300, y: 100, angle: 270, twin: true })
    ).toBe('M 0 0 C 100 0, 300 50, 300 100');
  });

  it('draws two side ends, and the same angles without the twin mark, exactly as before', () => {
    expect(getCurvedPath({ x: 0, y: 0, angle: 0 }, { x: 200, y: 50, angle: 180 })).toBe(
      'M 0 0 C 100 0, 100 50, 200 50'
    );
    // a reroute's sockets up and down measure the horizontal distance still
    expect(getCurvedPath({ x: 0, y: 0, angle: 90 }, { x: 100, y: 200, angle: 270 })).toBe(
      'M 0 0 C 0 50, 100 150, 100 200'
    );
  });

  it('leaves a twin along its axis towards a free end (the dragged preview)', () => {
    expect(getCurvedPath({ x: 0, y: 0, angle: 90, twin: true }, { x: 10, y: 80 })).toBe(
      'M 0 0 C 0 40, 10 40, 10 80'
    );
  });

  it('puts a twin wire chip at the middle of its own curve', () => {
    const a = { x: 0, y: 0, angle: 90, twin: true };
    const b = { x: 40, y: 200, angle: 270, twin: true };
    expect(getCurveMidpoint(a, b)).toEqual({ x: 20, y: 100 });
  });
});

describe("a twin socket's id", () => {
  it('names the port it belongs to, and is never the port itself', () => {
    expect(twinPortId('in')).not.toBe('in');
    expect(socketOfPortId(twinPortId('in'))).toEqual({ port: 'in', twin: true });
    expect(socketOfPortId('in')).toEqual({ port: 'in', twin: false });
    expect(socketOfPortId(twinPortId('p12'))).toEqual({ port: 'p12', twin: true });
  });

  it('faces up for an input and down for an output', () => {
    expect(twinAngle('receiver')).toBe(270);
    expect(twinAngle('transmitter')).toBe(90);
  });
});
