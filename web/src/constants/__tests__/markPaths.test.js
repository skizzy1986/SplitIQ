import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import * as mark from '../markPaths.js';

// A path string is data, so check it as data: only the commands the module
// uses, numbers that parse, and every subpath closed.
const COMMANDS = /^[MLHVQAZ0-9 .,-]+$/;
const subpaths = (d) => d.split('M').filter(Boolean);

describe('markPaths', () => {
  it('is data only: no import, no export of anything but strings and numbers', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../markPaths.js'),
      'utf8'
    );
    expect(src).not.toMatch(/^\s*import\s/m);
    for (const v of Object.values(mark)) {
      expect(['string', 'number']).toContain(typeof v);
    }
  });

  it('holds no colour: the caller picks it', () => {
    for (const v of Object.values(mark)) {
      if (typeof v === 'string') expect(v).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });

  it.each(['MARK_TILE_PATH', 'MARK_S_PATH', 'WORDMARK_PATH'])(
    '%s is well formed and closed',
    (name) => {
      const d = mark[name];
      expect(d).toMatch(COMMANDS);
      expect(d.startsWith('M')).toBe(true);
      for (const sp of subpaths(d)) expect(sp.endsWith('Z')).toBe(true);
      expect(d).not.toMatch(/NaN|undefined/);
    }
  );

  it('draws the icon: 192 grid, the 15..177 square with rx 24 and a 6 stroke', () => {
    expect(mark.MARK_SIZE).toBe(192);
    expect(mark.MARK_VIEWBOX).toBe('0 0 192 192');
    expect(mark.MARK_STROKE_WIDTH).toBe(6);
    // Four quarter arcs of radius 24 between corners at 15 and 177.
    expect(mark.MARK_TILE_PATH.match(/A24 24 0 0 1/g)).toHaveLength(4);
    expect(mark.MARK_TILE_PATH).toContain('M39 15H153');
    expect(mark.MARK_TILE_PATH).toContain('V153');
  });

  it('keeps the S inside the square, centred on x = 96 as the icon centres it', () => {
    const nums = mark.MARK_S_PATH.replace(/[A-Za-z]/g, ' ')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    expect(nums.every(Number.isFinite)).toBe(true);
    // Coordinates alternate x, y except for H and V, so take a conservative
    // bound over all of them: nothing leaves the inner edge of the stroke.
    expect(Math.min(...nums)).toBeGreaterThan(18);
    expect(Math.max(...nums)).toBeLessThan(174);
  });

  // #838: the bound above lets the S drift or shrink anywhere inside the square.
  // Pin its ink box exactly: walk the path (M, L, H, V, Q, Z, absolute) and take
  // every on-curve point plus each quadratic's turning point, so the box is the
  // outline's own, not its control points'.
  it('draws the S with its ink box centred at (96.15, 81.6), 47.9 by 75.64', () => {
    const t = mark.MARK_S_PATH.match(/[A-Za-z]|-?\d*\.?\d+/g);
    const xs = [];
    const ys = [];
    let [x, y, i, cmd, segments] = [0, 0, 0, '', 0];
    const num = () => Number(t[i++]);
    // The turning point of one axis of a quadratic, if it falls inside (0, 1).
    const turn = (p0, p1, p2, out) => {
      const den = p0 - 2 * p1 + p2;
      const s = den === 0 ? -1 : (p0 - p1) / den;
      if (s > 0 && s < 1)
        out.push((1 - s) ** 2 * p0 + 2 * (1 - s) * s * p1 + s * s * p2);
    };
    while (i < t.length) {
      if (/[A-Za-z]/.test(t[i])) cmd = t[i++];
      if (cmd === 'Z') {
        cmd = '';
        continue;
      }
      if (cmd === 'M' || cmd === 'L') [x, y] = [num(), num()];
      else if (cmd === 'H') x = num();
      else if (cmd === 'V') y = num();
      else if (cmd === 'Q') {
        const [cx, cy, ex, ey] = [num(), num(), num(), num()];
        turn(x, cx, ex, xs);
        turn(y, cy, ey, ys);
        [x, y] = [ex, ey];
      } else throw new Error(`unexpected command ${cmd}`);
      if (cmd !== 'M') segments += 1;
      xs.push(x);
      ys.push(y);
    }
    // A path that walks nothing cannot pass (the S has 27 segments today).
    expect(segments).toBeGreaterThan(0);
    const [x0, x1, y0, y1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    const r = (v) => Number(v.toFixed(2));
    expect([r(x0), r(y0), r(x1), r(y1)]).toEqual([72.2, 43.78, 120.1, 119.42]);
    expect([r((x0 + x1) / 2), r((y0 + y1) / 2)]).toEqual([96.15, 81.6]);
    expect([r(x1 - x0), r(y1 - y0)]).toEqual([47.9, 75.64]);
  });

  it('gives the wordmark a viewBox that matches its width and height', () => {
    expect(mark.WORDMARK_VIEWBOX).toBe(
      `0 0 ${mark.WORDMARK_WIDTH} ${mark.WORDMARK_HEIGHT}`
    );
    expect(mark.WORDMARK_WIDTH / mark.WORDMARK_HEIGHT).toBeGreaterThan(5);
  });
});
