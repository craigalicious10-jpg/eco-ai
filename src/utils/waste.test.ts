import test from 'node:test';
import assert from 'node:assert/strict';
import { assessImagePixelsQuality, CATEGORY_META } from './waste';

test('assessImagePixelsQuality flags dark, flat/blurry, and tiny images', () => {
  const tiny = new Uint8ClampedArray(100 * 100 * 4).fill(120);
  const resTiny = assessImagePixelsQuality(tiny, 100, 100);
  assert.equal(resTiny.ok, false);
  assert.ok(resTiny.warnings.some((w) => w.includes('small')));
  assert.ok(resTiny.warnings.some((w) => w.includes('blurry')));

  const dark = new Uint8ClampedArray(300 * 300 * 4).fill(10);
  const resDark = assessImagePixelsQuality(dark, 300, 300);
  assert.equal(resDark.ok, false);
  assert.ok(resDark.warnings.some((w) => w.includes('dark')));

  // Crisp checkerboard-like image with good brightness & edges
  const good = new Uint8ClampedArray(300 * 300 * 4);
  for (let i = 0; i < 300 * 300; i++) {
    const v = i % 2 === 0 ? 180 : 90;
    good[i * 4] = v;
    good[i * 4 + 1] = v;
    good[i * 4 + 2] = v;
    good[i * 4 + 3] = 255;
  }
  const resGood = assessImagePixelsQuality(good, 300, 300);
  assert.equal(resGood.ok, true);
  assert.equal(resGood.warnings.length, 0);
});

test('CATEGORY_META marks hazardous categories accurately', () => {
  assert.equal(CATEGORY_META.battery.hazardous, true);
  assert.equal(CATEGORY_META.e_waste.hazardous, true);
  assert.equal(CATEGORY_META.medical.hazardous, true);
  assert.equal(CATEGORY_META.hazardous.hazardous, true);
  assert.equal(CATEGORY_META.plastic.hazardous, false);
  assert.equal(CATEGORY_META.organic.hazardous, false);
});
