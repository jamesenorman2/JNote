import { describe, expect, it } from 'vitest';
import { parsePictureTitle, pictureTitle } from './picture';

describe('picture size and crop in the image title', () => {
  it('reads and writes width and crop, keeping any other title text', () => {
    const look = parsePictureTitle('Site photo; w=320; crop=0.1,0,0.05,0');
    expect(look).toEqual({ w: 320, crop: { l: 0.1, t: 0, r: 0.05, b: 0 }, rest: 'Site photo' });
    expect(pictureTitle(look)).toBe('w=320; crop=0.1,0,0.05,0; Site photo');
  });
  it('an untouched picture has no title', () => {
    expect(pictureTitle(parsePictureTitle(null))).toBeNull();
    expect(pictureTitle({ rest: '', crop: { l: 0, t: 0, r: 0, b: 0 } })).toBeNull();
  });
  it('ignores nonsense', () => {
    expect(parsePictureTitle('w=3; crop=a,b,c,d')).toEqual({ rest: 'w=3; crop=a,b,c,d' });
  });
});
