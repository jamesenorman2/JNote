import { describe, expect, it } from 'vitest';
import { cssColor } from './colors';

describe('cssColor', () => {
  it('maps names to tokens, keeps hex (OneNote) and ignores junk', () => {
    expect(cssColor('blue')).toBe('var(--bm-blue)');
    expect(cssColor('#FFD869')).toBe('#FFD869');
    expect(cssColor('chartreuse; background: url(x)')).toBeUndefined();
    expect(cssColor(undefined)).toBeUndefined();
  });
});
