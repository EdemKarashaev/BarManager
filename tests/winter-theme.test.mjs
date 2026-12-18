import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTheme } from '../src/lib/winter-theme.ts';

for (const theme of ['light', 'dark']) {
  test('Winter season, override and restoration: ' + theme, () => {
    const start = Date.parse('2026-12-17T21:00:00Z');
    const end = Date.parse('2027-01-17T21:00:00Z');
    assert.equal(resolveTheme(start - 1, theme, false), theme);
    assert.equal(resolveTheme(start, theme, false), 'winter');
    assert.equal(resolveTheme(end - 1, theme, false), 'winter');
    assert.equal(resolveTheme(start, theme, true), theme);
    assert.equal(resolveTheme(end, theme, false), theme);
  });
}
