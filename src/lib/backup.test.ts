import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT_VERSION,
  BACKUP_RETENTION_DAYS,
  buildBackupFileName,
  createBackupEnvelope,
  parseAndValidateBackupPayload,
  parseBackupDateFromFileName,
  planFiveDayRetention,
  resolveBackupLoginHint,
} from './backup';
import { createDemoSeedState } from '../db/seed';
import type { DriveBackupFile } from '../types/models';

function makeDriveFile(id: string, backupDate: string, modifiedTime?: string): DriveBackupFile {
  return {
    id,
    name: `karatledger-backup-${backupDate}-gmail-owner_gmail_com.json`,
    backupDate,
    modifiedTime: modifiedTime ?? `${backupDate}T18:00:00.000Z`,
    sizeBytes: 14200,
    identityMode: 'EMAIL',
    profileEmail: 'owner@gmail.com',
    registeredMobile: '9820456712',
    companyName: 'Zaveri Heritage Ornaments Pvt. Ltd.',
  };
}

test('buildBackupFileName and parseBackupDateFromFileName tag Gmail or Mobile cleanly', () => {
  const emailName = buildBackupFileName('2026-11-27', 'EMAIL', 'Zaveri.Owner@gmail.com', '9820456712');
  assert.equal(emailName, 'karatledger-backup-2026-11-27-gmail-zaveri_owner_gmail_com.json');
  assert.equal(parseBackupDateFromFileName(emailName), '2026-11-27');

  const mobileName = buildBackupFileName('2026-11-27', 'MOBILE', 'owner@gmail.com', '+91 98204-56712');
  assert.equal(mobileName, 'karatledger-backup-2026-11-27-mobile-91_98204_56712.json');
  assert.equal(parseBackupDateFromFileName(mobileName), '2026-11-27');
});

test('planFiveDayRetention creates non-destructively when under 5 days and target date is new', () => {
  const existing = [
    makeDriveFile('f1', '2026-11-26'),
    makeDriveFile('f2', '2026-11-25'),
    makeDriveFile('f3', '2026-11-24'),
  ];

  const plan = planFiveDayRetention(existing, '2026-11-27', BACKUP_RETENTION_DAYS);
  assert.equal(plan.existingTargetDateFile, null);
  assert.equal(plan.filesToKeep.length, 3);
  assert.equal(plan.filesToDelete.length, 0);
  assert.equal(plan.resultingDayCount, 4);
  assert.equal(plan.requiresDestructiveConfirmation, false);
});

test('planFiveDayRetention prunes oldest days beyond 5-day rolling window and requires confirmation', () => {
  const existing = [
    makeDriveFile('d6', '2026-11-26'),
    makeDriveFile('d5', '2026-11-25'),
    makeDriveFile('d4', '2026-11-24'),
    makeDriveFile('d3', '2026-11-23'),
    makeDriveFile('d2', '2026-11-22'),
    makeDriveFile('d1', '2026-11-21'),
  ];

  const plan = planFiveDayRetention(existing, '2026-11-27', 5);
  assert.equal(plan.existingTargetDateFile, null);
  assert.deepEqual(
    plan.filesToKeep.map((f) => f.backupDate),
    ['2026-11-26', '2026-11-25', '2026-11-24', '2026-11-23'],
  );
  assert.deepEqual(
    plan.filesToDelete.map((f) => f.backupDate),
    ['2026-11-22', '2026-11-21'],
  );
  assert.equal(plan.resultingDayCount, 5);
  assert.equal(plan.requiresDestructiveConfirmation, true);
});

test('planFiveDayRetention flags same-day overwrite and deduplicates duplicate daily files', () => {
  const existing = [
    makeDriveFile('today-new', '2026-11-27', '2026-11-27T14:00:00.000Z'),
    makeDriveFile('today-old', '2026-11-27', '2026-11-27T09:00:00.000Z'),
    makeDriveFile('d4', '2026-11-26'),
    makeDriveFile('d3', '2026-11-25'),
    makeDriveFile('d2', '2026-11-24'),
    makeDriveFile('d1', '2026-11-23'),
  ];

  const plan = planFiveDayRetention(existing, '2026-11-27', 5);
  assert.equal(plan.existingTargetDateFile?.id, 'today-new');
  assert.equal(plan.filesToKeep.length, 4);
  assert.deepEqual(
    plan.filesToDelete.map((f) => f.id),
    ['today-old'],
  );
  assert.equal(plan.resultingDayCount, 5);
  assert.equal(plan.requiresDestructiveConfirmation, true);
});

test('createBackupEnvelope and parseAndValidateBackupPayload round-trip full workshop state cleanly', () => {
  const seeded = createDemoSeedState();
  const envelope = createBackupEnvelope(seeded, '2026-11-27', 'MOBILE', '2026-11-27T10:30:00.000Z');
  assert.equal(envelope.format, BACKUP_FORMAT_VERSION);
  assert.equal(envelope.identityMode, 'MOBILE');
  assert.equal(envelope.summary.dieCuttingRecords, seeded.dieCuttingRecords.length);
  assert.equal(envelope.summary.transactions, seeded.goldsmithTransactions.length);

  const parsed = parseAndValidateBackupPayload(JSON.stringify(envelope));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.envelope.companyName, seeded.profile.companyName);
    assert.equal(parsed.envelope.registeredMobile, seeded.profile.mobileNumber);
    assert.equal(parsed.envelope.data.goldsmithTransactions.length, seeded.goldsmithTransactions.length);
    assert.equal(parsed.envelope.data.dieCutters.length, seeded.dieCutters.length);
    assert.equal(parsed.envelope.data.dieCuttingRecords.length, seeded.dieCuttingRecords.length);
    assert.equal(parsed.envelope.data.machiningShops.length, seeded.machiningShops.length);
    assert.equal(parsed.envelope.data.machiningRecords.length, seeded.machiningRecords.length);
    // Confirm wastageWeight, ornamentName, unified Die Cutting & Machining PENDING/COMPLETED records survived round-trip
    const creditTx = parsed.envelope.data.goldsmithTransactions.find(
      (t) => t.transactionType === 'CREDIT' && t.wastageWeight > 0,
    );
    assert.ok(creditTx && creditTx.wastageWeight > 0);
    const wipDebitTx = parsed.envelope.data.goldsmithTransactions.find(
      (t) => t.transactionType === 'DEBIT' && Boolean(t.ornamentName),
    );
    assert.ok(wipDebitTx && wipDebitTx.ornamentName);
    const diePending = parsed.envelope.data.dieCuttingRecords.find((d) => d.status === 'PENDING');
    assert.ok(diePending && diePending.metalIssued > 0 && diePending.amountRupees === 0);
    const dieCompleted = parsed.envelope.data.dieCuttingRecords.find(
      (d) => d.status === 'COMPLETED' && d.amountRupees > 0,
    );
    assert.ok(
      dieCompleted &&
        dieCompleted.metalIssued > 0 &&
        dieCompleted.metalReceived > 0 &&
        dieCompleted.amountRupees > 0 &&
        Boolean(dieCompleted.receivedAt),
    );
    const machPending = parsed.envelope.data.machiningRecords.find((m) => m.status === 'PENDING');
    assert.ok(
      machPending && machPending.weightIssued > 0 && machPending.enamelWeight === 0 && machPending.carat,
    );
    const machCompleted = parsed.envelope.data.machiningRecords.find(
      (m) => m.status === 'COMPLETED',
    );
    assert.ok(
      machCompleted &&
        machCompleted.weightIssued > 0 &&
        machCompleted.enamelWeight > 0 &&
        machCompleted.totalWeightReceived > 0 &&
        machCompleted.wastageWeight > 0 &&
        machCompleted.dustWeight > 0 &&
        Boolean(machCompleted.receivedAt),
    );
  }
});

test('parseAndValidateBackupPayload accepts legacy raw DatabaseState and rejects corrupted files', () => {
  const seeded = createDemoSeedState();
  const legacyResult = parseAndValidateBackupPayload(JSON.stringify(seeded));
  assert.equal(legacyResult.ok, true);

  const invalidJson = parseAndValidateBackupPayload('{broken json');
  assert.equal(invalidJson.ok, false);

  const badMetal = structuredClone(seeded);
  (badMetal.dieCuttingRecords[0] as unknown as { metalType: string }).metalType = 'PLATINUM';
  const badMetalResult = parseAndValidateBackupPayload(JSON.stringify(badMetal));
  assert.equal(badMetalResult.ok, false);
});

test('resolveBackupLoginHint resolves Gmail or registered mobile number appropriately', () => {
  assert.equal(
    resolveBackupLoginHint('EMAIL', 'owner@gmail.com', '9820456712'),
    'owner@gmail.com',
  );
  assert.equal(
    resolveBackupLoginHint('MOBILE', 'owner@gmail.com', '9820456712'),
    '9820456712',
  );
  assert.equal(resolveBackupLoginHint('EMAIL', 'not-an-email', '9820456712'), undefined);
});
