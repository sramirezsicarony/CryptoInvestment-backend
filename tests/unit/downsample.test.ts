import { describe, expect, it } from 'vitest';
import { downsample } from '../../src/utils/downsample.js';

const series = (n: number) => Array.from({ length: n }, (_, i) => ({ t: i * 1000, price: i }));

describe('downsample', () => {
  it('no toca series que ya caben en el máximo', () => {
    const points = series(10);
    expect(downsample(points, 500)).toBe(points);
  });

  it('reduce a como máximo N puntos conservando el primero y el último', () => {
    const result = downsample(series(8640), 500);

    expect(result.length).toBeLessThanOrEqual(500);
    expect(result.length).toBeGreaterThan(450);
    expect(result[0]).toEqual({ t: 0, price: 0 });
    expect(result.at(-1)).toEqual({ t: 8639000, price: 8639 });
  });

  it('mantiene el orden cronológico', () => {
    const result = downsample(series(2000), 100);
    for (let i = 1; i < result.length; i++) {
      expect(result[i]!.t).toBeGreaterThan(result[i - 1]!.t);
    }
  });
});
