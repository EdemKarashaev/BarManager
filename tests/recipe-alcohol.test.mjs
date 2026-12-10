import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateAlcoholStrength,
  formatAlcoholStrength,
} from '../src/lib/recipe-alcohol.ts';

test('vodka infusion without arbitrary correction', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 1000, unit: 'мл', abv: 40 },
    ], 1600, 'мл'),
    25
  );
});

test('multiple alcoholic ingredients', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 500, unit: 'мл', abv: 40 },
      { quantity: 500, unit: 'мл', abv: 20 },
    ], 1000, 'мл'),
    30
  );
});

test('liters are converted to milliliters', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 1, unit: 'л', abv: 40 },
    ], 2, 'л'),
    20
  );
});

test('unknown density blocks mass conversion', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 1000, unit: 'г', abv: 40 },
    ], 1500, 'мл'),
    null
  );
});

test('invalid strength is rejected', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 1000, unit: 'мл', abv: 120 },
    ], 1500, 'мл'),
    null
  );
});

test('small strength rounds to one decimal', () => {
  assert.equal(
    calculateAlcoholStrength([
      { quantity: 100, unit: 'мл', abv: 0.5 },
    ], 1000, 'мл'),
    0.1
  );
});

test('label uses decimal comma', () => {
  assert.equal(
    formatAlcoholStrength(24.5),
    '24,5% об.'
  );
});

test('filtered base yield determines final strength', () => {
  assert.equal(calculateAlcoholStrength([{quantity:1000,unit:'мл',abv:50}],1900,'мл',undefined,900),23.7);
});
