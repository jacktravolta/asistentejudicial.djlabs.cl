#!/usr/bin/env node
// Deterministic unit tests for the speech number engine (Chilean Spanish).

import assert from 'node:assert/strict';
import {
  numberToSpanishWords,
  speakableText,
} from '../js/speech-numbers.js';

/** Runs a table of cases and reports every failure. */
function runCases(label, cases, run) {
  const failures = [];

  for (const testCase of cases) {
    const observed = run(testCase.input);
    try {
      assert.equal(observed, testCase.expected);
      console.log(`  PASS  ${JSON.stringify(testCase.input)} -> ${JSON.stringify(observed)}`);
    } catch {
      failures.push({ ...testCase, observed });
      console.log(`  FAIL  ${JSON.stringify(testCase.input)} -> ${JSON.stringify(observed)}`
        + ` (expected ${JSON.stringify(testCase.expected)})`);
    }
  }

  console.log(`${label}: ${cases.length - failures.length}/${cases.length} passed`);
  return failures;
}

// The money amounts: the voice says "mil pesos", not "uno punto cero cero cero".
const speakableCases = [
  { input: '$1.000', expected: 'mil pesos' },
  { input: '$1.000,50', expected: 'mil pesos con cincuenta centavos' },
  {
    input: '$1.234.567',
    expected: 'un millón doscientos treinta y cuatro mil quinientos sesenta y siete pesos',
  },
  {
    input: '$1.234.567,89',
    expected: 'un millón doscientos treinta y cuatro mil quinientos sesenta y siete pesos'
      + ' con ochenta y nueve centavos',
  },
  { input: '$0', expected: 'cero pesos' },
  { input: 'US$ 250', expected: 'doscientos cincuenta dólares' },
  { input: '€30', expected: 'treinta euros' },
  { input: '1.000 pesos', expected: 'mil pesos' },
  { input: '15%', expected: 'quince por ciento' },
  { input: '21.719', expected: 'veintiún mil setecientos diecinueve' },
  { input: '3,5', expected: 'tres coma cinco' },
  { input: '3.14', expected: 'tres coma catorce' },
  { input: '-5', expected: 'menos cinco' },
  { input: '2026', expected: 'dos mil veintiséis' },
  {
    input: 'La Ley 21.719, artículo 161, rige desde el 2026.',
    expected: 'La Ley veintiún mil setecientos diecinueve, artículo ciento sesenta y uno,'
      + ' rige desde el dos mil veintiséis.',
  },
  { input: 'https://ejemplo.cl/2026/11/29', expected: 'https://ejemplo.cl/2026/11/29' },
  { input: 'IP 192.168.1.1', expected: 'IP 192.168.1.1' },
  { input: 'abc123', expected: 'abc123' },

  // Extra coverage of the same rules.
  { input: '$1.000 pesos', expected: 'mil pesos' },
  { input: 'USD 250', expected: 'doscientos cincuenta dólares' },
  { input: 'CLP 1.000', expected: 'mil pesos' },
  { input: 'EUR 30', expected: 'treinta euros' },
  { input: '€ 30 euros', expected: 'treinta euros' },
  { input: '$0,50', expected: 'cero pesos con cincuenta centavos' },
  { input: '$1.000.000', expected: 'un millón de pesos' },
  { input: '$2.000.000', expected: 'dos millones de pesos' },
  // The standard apocopes before "mil" and "millones".
  { input: '$100.000', expected: 'cien mil pesos' },
  { input: '$21.000', expected: 'veintiún mil pesos' },
  { input: '$21.000.000', expected: 'veintiún millones de pesos' },
  { input: '$100.000.000', expected: 'cien millones de pesos' },
  { input: 'El pago es $1.000 (neto).', expected: 'El pago es mil pesos (neto).' },
  { input: '0.05', expected: 'cero coma cero cinco' },
  { input: '3,5%', expected: 'tres coma cinco por ciento' },
  { input: '29/11/2026', expected: '29/11/2026' },
  { input: '10:30', expected: '10:30' },
  { input: 'código 1234', expected: 'código mil doscientos treinta y cuatro' },
];

// The number engine on its own.
const numberCases = [
  { input: 0, expected: 'cero' },
  { input: 1, expected: 'uno' },
  { input: 19, expected: 'diecinueve' },
  { input: 20, expected: 'veinte' },
  { input: 21, expected: 'veintiuno' },
  { input: 22, expected: 'veintidós' },
  { input: 23, expected: 'veintitrés' },
  { input: 24, expected: 'veinticuatro' },
  { input: 25, expected: 'veinticinco' },
  { input: 26, expected: 'veintiséis' },
  { input: 27, expected: 'veintisiete' },
  { input: 28, expected: 'veintiocho' },
  { input: 29, expected: 'veintinueve' },
  { input: 30, expected: 'treinta' },
  { input: 31, expected: 'treinta y uno' },
  { input: 99, expected: 'noventa y nueve' },
  { input: 100, expected: 'ciento' },
  { input: 101, expected: 'ciento uno' },
  { input: 161, expected: 'ciento sesenta y uno' },
  { input: 200, expected: 'doscientos' },
  { input: 500, expected: 'quinientos' },
  { input: 999, expected: 'novecientos noventa y nueve' },
  { input: 1000, expected: 'mil' },
  { input: 1001, expected: 'mil uno' },
  { input: 21000, expected: 'veintiún mil' },
  { input: 21719, expected: 'veintiún mil setecientos diecinueve' },
  { input: 31000, expected: 'treinta y un mil' },
  { input: 100000, expected: 'cien mil' },
  { input: 101000, expected: 'ciento un mil' },
  { input: 121000, expected: 'ciento veintiún mil' },
  { input: 1500000, expected: 'un millón quinientos mil' },
  { input: 1000000, expected: 'un millón' },
  { input: 2000000, expected: 'dos millones' },
  { input: 21000000, expected: 'veintiún millones' },
  { input: 100000000, expected: 'cien millones' },
  { input: 1000000000, expected: 'mil millones' },
  { input: 2000000000, expected: 'dos mil millones' },
  { input: 21000000000, expected: 'veintiún mil millones' },
  { input: -5, expected: 'menos cinco' },
  { input: 2026, expected: 'dos mil veintiséis' },
  { input: 3.14, expected: 'tres coma catorce' },
  { input: 0.05, expected: 'cero coma cero cinco' },
  { input: '21.719', expected: 'veintiún mil setecientos diecinueve' },
  { input: '1.234.567', expected: 'un millón doscientos treinta y cuatro mil quinientos sesenta y siete' },
  { input: '3,5', expected: 'tres coma cinco' },
];

console.log('speakableText:');
const speakableFailures = runCases('speakableText', speakableCases, (input) => speakableText(input));

console.log('numberToSpanishWords:');
const numberFailures = runCases('numberToSpanishWords', numberCases, (input) => numberToSpanishWords(input));

// Non-string and empty inputs are returned untouched.
const identityFailures = [];
const identityCases = [
  { input: 123, expected: 123 },
  { input: '', expected: '' },
  { input: '   ', expected: '   ' },
  { input: null, expected: null },
];
for (const testCase of identityCases) {
  const observed = speakableText(testCase.input);
  try {
    assert.equal(observed, testCase.expected);
    console.log(`  PASS  ${JSON.stringify(testCase.input)} -> ${JSON.stringify(observed)}`);
  } catch {
    identityFailures.push({ ...testCase, observed });
    console.log(`  FAIL  ${JSON.stringify(testCase.input)} -> ${JSON.stringify(observed)}`
      + ` (expected ${JSON.stringify(testCase.expected)})`);
  }
}
console.log(`identity: ${identityCases.length - identityFailures.length}/${identityCases.length} passed`);

const failures = speakableFailures.length + numberFailures.length + identityFailures.length;
if (failures > 0) {
  console.error(`speech numbers unit tests: FAIL (${failures} failed)`);
  process.exit(1);
}

console.log('speech numbers unit tests: PASS');
