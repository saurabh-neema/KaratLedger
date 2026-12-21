import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKarigarAppInstallUrl,
  buildKarigarBackupEnvelope,
  buildKarigarInviteMessage,
  buildMailtoLink,
  buildSmsDeepLink,
  buildVerifiedReturnCreditTx,
  buildWhatsAppDeepLink,
  calculateWeightDiscrepancy,
  computeOtpInviteId,
  createOtpExpiryIso,
  generateOwnerOtp,
  isOtpValid,
  normalizeLoginPhone,
  sanitizeKarigarSelfProfileUpdate,
  validateKarigarBackupEnvelope,
} from './karigarSyncLogic';
import type { KarigarAccountSync, KarigarReturnRecord } from '../types/karigarSync';

const sampleKarigar: KarigarAccountSync = {
  karigarId: 'gs-ramesh',
  ownerUid: 'owner-1',
  karigarUid: 'karigar-uid-1',
  claimedInviteId: 'inv-1',
  name: 'Ramesh Soni',
  mobileNumber: '9820112233',
  address: 'Shop 4, Zaveri Bazaar, Mumbai',
  photoDataUrl: 'data:image/jpeg;base64,OWNERPHOTO123',
  whatsappNumber: '',
  emailId: '',
  otpActive: true,
  otpExpiresAt: createOtpExpiryIso(Date.now()),
  activeOtp: '482910',
  companyName: 'Shree Swarna Ornaments',
  ownerMobile: '9811002233',
  ownerEmail: 'owner@swarna.in',
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

test('phone normalization and OTP validation work accurately', async () => {
  assert.equal(normalizeLoginPhone('+91 98201-12233'), '9820112233');
  assert.equal(normalizeLoginPhone('09820112233'), '9820112233');

  const otp = generateOwnerOtp();
  assert.match(otp, /^\d{6}$/);

  const now = Date.parse('2026-11-28T10:00:00.000Z');
  const expires = createOtpExpiryIso(now);
  assert.equal(isOtpValid('482910', '482910', expires, now + 60_000), true);
  assert.equal(isOtpValid('000000', '482910', expires, now + 60_000), false);
  assert.equal(isOtpValid('482910', '482910', expires, now + 25 * 60 * 60 * 1000), false);

  const hash1 = await computeOtpInviteId('+91 9820112233', '482910');
  const hash2 = await computeOtpInviteId('9820112233', '482910');
  const hash3 = await computeOtpInviteId('9820112233', '482911');
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hash3);
  assert.ok(hash1.length >= 32);
});

test('karigar self-profile update strictly locks phone number, name, and owner photo', () => {
  const updated = sanitizeKarigarSelfProfileUpdate(sampleKarigar, {
    name: 'Hacked Name',
    mobileNumber: '7777777777',
    photoDataUrl: 'data:image/jpeg;base64,FAKEPHOTO',
    address: 'Bench 9, Kalbadevi, Mumbai',
    whatsappNumber: '9820998877',
    emailId: 'ramesh.karigar@gmail.com',
  });

  // Owner-controlled fields remain unchanged
  assert.equal(updated.name, 'Ramesh Soni');
  assert.equal(updated.mobileNumber, '9820112233');
  assert.equal(updated.photoDataUrl, 'data:image/jpeg;base64,OWNERPHOTO123');

  // Karigar-allowed fields are updated
  assert.equal(updated.address, 'Bench 9, Kalbadevi, Mumbai');
  assert.equal(updated.whatsappNumber, '9820998877');
  assert.equal(updated.emailId, 'ramesh.karigar@gmail.com');
});

test('weight discrepancy uses 3-decimal integer milligram precision', () => {
  assert.equal(calculateWeightDiscrepancy(25.1, 24.85), 0.25);
  assert.equal(calculateWeightDiscrepancy(10.005, 10.012), -0.007);
  assert.equal(calculateWeightDiscrepancy(15.0, 15.0), 0);
});

test('SMS, WhatsApp, and Mailto links are safely encoded', () => {
  const url = buildKarigarAppInstallUrl('https://karat.example.com/', '+91 9820112233');
  assert.equal(url, 'https://karat.example.com/karigar.html?phone=9820112233');

  const msg = buildKarigarInviteMessage({
    companyName: 'Shree Swarna Ornaments',
    karigarName: 'Ramesh Soni',
    mobileNumber: '9820112233',
    otp: '482910',
    appUrl: url,
  });
  assert.ok(msg.includes('Login ID (Phone): 9820112233'));
  assert.ok(msg.includes('Owner OTP: 482910'));
  assert.ok(msg.includes(url));

  const wa = buildWhatsAppDeepLink('9820112233', msg);
  assert.ok(wa.startsWith('https://wa.me/919820112233?text='));

  const sms = buildSmsDeepLink('9820112233', msg);
  assert.ok(sms.startsWith('sms:9820112233?body='));

  assert.equal(buildMailtoLink('not-an-email', 'Sub', 'Body'), '');
  assert.ok(
    buildMailtoLink('ramesh@example.com', 'Backup', 'Data').startsWith(
      'mailto:ramesh%40example.com?subject=',
    ),
  );
});

test('verified karigar return generates CREDIT transaction with owner-adjusted wastage', () => {
  const ret: KarigarReturnRecord = {
    returnId: 'RET-1',
    ownerUid: 'owner-1',
    karigarId: 'gs-ramesh',
    karigarUid: 'karigar-uid-1',
    karigarName: 'Ramesh Soni',
    metalType: 'GOLD',
    itemName: 'Bridal Necklace',
    carat: '22K (916)',
    karigarWeight: 18.45,
    karigarWastage: 0.75,
    karigarNotes: 'Polished and ready',
    status: 'PENDING_OWNER_VERIFICATION',
    ownerVerifiedWeight: 0,
    ownerVerifiedWastage: 0,
    ownerNotes: '',
    linkedTransactionId: '',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  };

  const creditTx = buildVerifiedReturnCreditTx(
    ret,
    18.45,
    0.55, // Owner lowered wastage from 0.750 g to 0.550 g
    'Verified on digital scale',
    [],
    new Date('2026-11-28T11:30:00.000Z'),
  );

  assert.equal(creditTx.transactionType, 'CREDIT');
  assert.equal(creditTx.goldsmithId, 'gs-ramesh');
  assert.equal(creditTx.metalType, 'GOLD');
  assert.equal(creditTx.carat, '22K (916)');
  assert.equal(creditTx.weight, 18.45);
  assert.equal(creditTx.wastageWeight, 0.55);
  assert.ok(creditTx.notes.includes('Wastage adjusted 0.750 g -> 0.550 g'));
});

test('karigar personal backup envelope isolates only that karigar records', () => {
  const env = buildKarigarBackupEnvelope(
    sampleKarigar,
    [
      {
        dispatchId: 'D1',
        transactionId: 'GS-1',
        ownerUid: 'owner-1',
        karigarId: 'gs-ramesh',
        karigarUid: 'karigar-uid-1',
        karigarName: 'Ramesh Soni',
        metalType: 'GOLD',
        itemName: 'Chain',
        ornamentName: 'Necklace',
        carat: '22K (916)',
        issuedWeight: 20,
        notes: '',
        transactionDate: '2026-11-28',
        status: 'ACCEPTED',
        karigarObservedWeight: 20,
        weightDifference: 0,
        karigarResponseNote: '',
        ownerResolutionNote: '',
        createdAt: '2026-11-28T00:00:00.000Z',
        updatedAt: '2026-11-28T00:00:00.000Z',
      },
      {
        dispatchId: 'D2',
        transactionId: 'GS-2',
        ownerUid: 'owner-1',
        karigarId: 'gs-other',
        karigarUid: 'karigar-uid-2',
        karigarName: 'Other Karigar',
        metalType: 'GOLD',
        itemName: 'Ring',
        ornamentName: '',
        carat: '22K (916)',
        issuedWeight: 10,
        notes: '',
        transactionDate: '2026-11-28',
        status: 'PENDING_ACCEPTANCE',
        karigarObservedWeight: 0,
        weightDifference: 0,
        karigarResponseNote: '',
        ownerResolutionNote: '',
        createdAt: '2026-11-28T00:00:00.000Z',
        updatedAt: '2026-11-28T00:00:00.000Z',
      },
    ],
    [],
    [],
  );

  assert.equal(validateKarigarBackupEnvelope(env), true);
  assert.equal(env.dispatches.length, 1);
  assert.equal(env.dispatches[0].karigarId, 'gs-ramesh');
});
