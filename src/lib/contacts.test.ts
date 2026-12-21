import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNativeContactAddress,
  normalizeContactPhone,
  parseVCardText,
} from './contacts';

test('normalizeContactPhone strips formatting and reduces Indian +91 / 0-prefixed mobile numbers to 10 digits', () => {
  assert.equal(normalizeContactPhone('+91 98201-44556'), '9820144556');
  assert.equal(normalizeContactPhone('0091 98201 44556'), '9820144556');
  assert.equal(normalizeContactPhone('09820144556'), '9820144556');
  assert.equal(normalizeContactPhone('(9819) 223-410'), '9819223410');
  assert.equal(normalizeContactPhone('   '), '');
});

test('formatNativeContactAddress combines structured ContactAddress fields cleanly', () => {
  assert.equal(
    formatNativeContactAddress({
      addressLine: ['Shop 8, Zaveri Bazaar'],
      city: 'Mumbai',
      region: 'Maharashtra',
      postalCode: '400002',
      country: 'India',
    }),
    'Shop 8, Zaveri Bazaar, Mumbai, Maharashtra, 400002, India',
  );
  assert.equal(formatNativeContactAddress('  Kalbadevi Road, Mumbai  '), 'Kalbadevi Road, Mumbai');
  assert.equal(formatNativeContactAddress(undefined), '');
});

test('parseVCardText extracts single and multi-contact vCard (.vcf) entries with mobile preference and addresses', () => {
  const sampleVcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Verma;Mahesh;;;',
    'FN:Mahesh Verma',
    'TEL;TYPE=WORK,VOICE:022-22401234',
    'TEL;TYPE=CELL:+91 98205-77889',
    'ADR;TYPE=WORK:;;Bench 14\\, Dhanji Street;Mumbai;Maharashtra;400003;India',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:2.1',
    'N:Patel;Dinesh;;;',
    'TEL;CELL:09867123456',
    'ADR;HOME:;;Unit 3;Surat;Gujarat;395003;',
    'END:VCARD',
  ].join('\r\n');

  const parsed = parseVCardText(sampleVcf);
  assert.equal(parsed.length, 2);

  assert.deepEqual(parsed[0], {
    name: 'Mahesh Verma',
    mobileNumber: '9820577889',
    address: 'Bench 14, Dhanji Street, Mumbai, Maharashtra, 400003, India',
  });

  // Fallback to N field when FN is omitted
  assert.deepEqual(parsed[1], {
    name: 'Dinesh Patel',
    mobileNumber: '9867123456',
    address: 'Unit 3, Surat, Gujarat, 395003',
  });
});

test('parseVCardText handles empty or malformed text gracefully', () => {
  assert.deepEqual(parseVCardText(''), []);
  assert.deepEqual(parseVCardText('not a vcard'), []);
});
