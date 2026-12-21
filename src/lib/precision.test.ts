import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addWeights,
  subtractWeights,
  formatWeight,
  formatSignedWeight,
  parseWeightInput,
  calculateDieCuttingDifference,
  calculateMachiningReceiptSummary,
  generateDateTimeId,
  addRupees,
  parseRupeesInput,
  isValidRupeesInput,
  formatRupees,
} from './precision';

test('3-decimal milligram arithmetic prevents IEEE-754 floating-point drift', () => {
  assert.equal(addWeights(0.1, 0.2), 0.3);
  assert.equal(addWeights(12.45, 3.125, 0.005), 15.58);
  assert.equal(subtractWeights(14.235, 12.1), 2.135);
  assert.equal(formatWeight(12.45), '12.450 g');
  assert.equal(formatWeight(0.005, false), '0.005');
  assert.equal(formatSignedWeight(1.35), '+1.350 g');
  assert.equal(formatSignedWeight(-0.25), '-0.250 g');
});

test('parseWeightInput enforces non-negative numbers with at most 3 decimals', () => {
  assert.equal(parseWeightInput('12.450'), 12.45);
  assert.equal(parseWeightInput('0.005'), 0.005);
  assert.equal(parseWeightInput('10'), 10);
  assert.equal(parseWeightInput('12.4567'), null);
  assert.equal(parseWeightInput('-1.200'), null);
  assert.equal(parseWeightInput(''), null);
  assert.equal(parseWeightInput('abc'), null);
});

test('die cutting difference and exact INR paise rupee helpers stay precise', () => {
  assert.equal(calculateDieCuttingDifference(18.5, 17.925), 0.575);
  assert.equal(calculateDieCuttingDifference(12.5, 12.15), 0.35);

  assert.equal(addRupees(1850.5, 1800, 0.1, 0.2), 3650.8);
  assert.equal(parseRupeesInput('1850.50'), 1850.5);
  assert.equal(parseRupeesInput('0'), 0);
  assert.equal(parseRupeesInput('12.345'), null);
  assert.equal(parseRupeesInput('-50'), null);
  assert.equal(isValidRupeesInput('1850.5'), true);
  assert.equal(isValidRupeesInput('1850.555'), false);
  assert.equal(formatRupees(3650.5), '₹3,650.50');
  assert.equal(formatRupees(125000), '₹1,25,000.00');
});

test('combined machining & enamel receipt summary deducts enamel weight and reconciles wastage + dust', () => {
  const receipt = calculateMachiningReceiptSummary(1.35, 35.6, 1.15, 0.8);
  assert.equal(receipt.netMetalReceived, 34.25); // 35.600 - 1.350
  assert.equal(receipt.metalAccounted, 36.2); // 34.250 + 1.150 + 0.800

  const noEnamel = calculateMachiningReceiptSummary(0, 48.25, 1.15, 0.6);
  assert.equal(noEnamel.netMetalReceived, 48.25);
  assert.equal(noEnamel.metalAccounted, 50.0);
});

test('generateDateTimeId produces exact PREFIX-YYYYMMDD-HHMMSS and avoids collisions', () => {
  const d = new Date(2026, 10, 27, 9, 15, 42); // 2026-11-27 09:15:42
  const id1 = generateDateTimeId('DIE', d);
  assert.equal(id1, 'DIE-20261127-091542');

  const id2 = generateDateTimeId('DIE', d, [id1]);
  assert.equal(id2, 'DIE-20261127-091543');

  assert.equal(generateDateTimeId('GS', d), 'GS-20261127-091542');
  assert.equal(generateDateTimeId('MCH', d), 'MCH-20261127-091542');
});
