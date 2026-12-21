import type {
  BackupEnvelope,
  BackupIdentityMode,
  BackupSummaryCounts,
  DatabaseState,
  DriveBackupFile,
} from '../types/models';
import { isValidState, normalizeState } from '../db/store';
import { SCHEMA_VERSION } from '../db/schema';

export const BACKUP_RETENTION_DAYS = 5;
export const BACKUP_FORMAT_VERSION = 'KARATLEDGER_BACKUP_V1' as const;

/**
 * Sanitizes an email or mobile number into a safe, lowercase filename tag.
 */
export function sanitizeBackupTag(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 48) || 'workshop';
}

/**
 * Generates a deterministic daily backup filename tagged with either the
 * profile Gmail address or registered mobile number.
 */
export function buildBackupFileName(
  backupDate: string,
  identityMode: BackupIdentityMode,
  profileEmail: string,
  registeredMobile: string,
): string {
  const prefix = identityMode === 'MOBILE' ? 'mobile' : 'gmail';
  const rawIdentity = identityMode === 'MOBILE' ? registeredMobile : profileEmail;
  const tag = sanitizeBackupTag(rawIdentity);
  return `karatledger-backup-${backupDate}-${prefix}-${tag}.json`;
}

/**
 * Extracts YYYY-MM-DD backup date from a KaratLedger backup filename.
 */
export function parseBackupDateFromFileName(fileName: string): string | null {
  const match = fileName.match(/karatledger-backup-(\d{4}-\d{2}-\d{2})/i);
  return match ? match[1] : null;
}

/**
 * Computes record counts for quick pre-restore inspection.
 */
export function computeBackupSummary(db: DatabaseState): BackupSummaryCounts {
  return {
    goldsmiths: db.goldsmiths.length,
    transactions: db.goldsmithTransactions.length,
    dieCuttingRecords: db.dieCuttingRecords.length,
    machiningRecords: db.machiningRecords.length,
  };
}

/**
 * Builds the versioned backup envelope ready for Google Drive upload or local download.
 */
export function createBackupEnvelope(
  db: DatabaseState,
  backupDate: string,
  identityMode: BackupIdentityMode,
  nowIso: string = new Date().toISOString(),
): BackupEnvelope {
  const normalized = normalizeState({
    ...db,
    schemaVersion: SCHEMA_VERSION,
  });

  return {
    format: BACKUP_FORMAT_VERSION,
    backupDate,
    createdAt: nowIso,
    identityMode,
    profileEmail: normalized.profile.emailAddress.trim(),
    registeredMobile: normalized.profile.mobileNumber.trim(),
    companyName: normalized.profile.companyName.trim(),
    summary: computeBackupSummary(normalized),
    data: normalized,
  };
}

export interface FiveDayRetentionPlan {
  /** Existing file(s) for targetDate; the newest can be updated in place and duplicates removed. */
  existingTargetDateFile: DriveBackupFile | null;
  /** Duplicate files for the same target date or older dates exceeding the 5-day rolling window. */
  filesToDelete: DriveBackupFile[];
  /** Existing files from other recent dates that will remain within the 5-day window. */
  filesToKeep: DriveBackupFile[];
  /** Total distinct daily backups that will exist after sync completes (max 5). */
  resultingDayCount: number;
  /** True when executing this sync will overwrite or delete existing Drive files (requires confirmation). */
  requiresDestructiveConfirmation: boolean;
}

/**
 * Pure 5-day rolling backup retention planner.
 *
 * Rules:
 * 1. Maintains at most 1 canonical backup per calendar date (YYYY-MM-DD).
 * 2. Keeps the newest `maxDays` (default 5) distinct backup days, including `targetDate`.
 * 3. Marks any older daily backups beyond the 5-day window (plus duplicate files for the same day)
 *    for explicit user-confirmed deletion.
 */
export function planFiveDayRetention(
  existingFiles: DriveBackupFile[],
  targetDate: string,
  maxDays: number = BACKUP_RETENTION_DAYS,
): FiveDayRetentionPlan {
  // Sort existing files newest-first by backupDate, then by modifiedTime
  const sorted = [...existingFiles].sort((a, b) => {
    const dateCmp = b.backupDate.localeCompare(a.backupDate);
    if (dateCmp !== 0) return dateCmp;
    return b.modifiedTime.localeCompare(a.modifiedTime);
  });

  const targetDateMatches = sorted.filter((f) => f.backupDate === targetDate);
  const existingTargetDateFile = targetDateMatches.length > 0 ? targetDateMatches[0] : null;
  const duplicateTargetDateFiles = targetDateMatches.slice(1);

  // Deduplicate other dates: keep only the newest file per distinct date
  const otherDatesCanonical: DriveBackupFile[] = [];
  const otherDateDuplicates: DriveBackupFile[] = [];
  const seenDates = new Set<string>([targetDate]);

  for (const file of sorted) {
    if (file.backupDate === targetDate) continue;
    if (!seenDates.has(file.backupDate)) {
      seenDates.add(file.backupDate);
      otherDatesCanonical.push(file);
    } else {
      otherDateDuplicates.push(file);
    }
  }

  // Remaining slots after reserving 1 slot for targetDate
  const remainingSlots = Math.max(0, maxDays - 1);
  const filesToKeep = otherDatesCanonical.slice(0, remainingSlots);
  const expiredFiles = otherDatesCanonical.slice(remainingSlots);

  const filesToDelete = [...duplicateTargetDateFiles, ...otherDateDuplicates, ...expiredFiles];
  const resultingDayCount = 1 + filesToKeep.length;
  const requiresDestructiveConfirmation =
    existingTargetDateFile !== null || filesToDelete.length > 0;

  return {
    existingTargetDateFile,
    filesToDelete,
    filesToKeep,
    resultingDayCount,
    requiresDestructiveConfirmation,
  };
}

export type BackupParseResult =
  | { ok: true; envelope: BackupEnvelope }
  | { ok: false; error: string };

/**
 * Strictly parses and validates a JSON backup payload (supports both KARATLEDGER_BACKUP_V1
 * envelopes and legacy raw DatabaseState exports). Guarantees metal segregation integrity
 * and rejects corrupted/malicious payloads before touching live app storage.
 */
export function parseAndValidateBackupPayload(rawJson: string): BackupParseResult {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Backup file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in backup file.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup file does not contain a valid JSON object.' };
  }

  const record = parsed as Record<string, unknown>;

  // Case 1: Versioned KARATLEDGER_BACKUP_V1 envelope
  if (record.format === BACKUP_FORMAT_VERSION) {
    if (!isValidState(record.data)) {
      return {
        ok: false,
        error: 'Backup data section is incomplete or corrupted (missing required ledger tables).',
      };
    }

    const integrityErr = validateDatabaseRecordsIntegrity(record.data);
    if (integrityErr) {
      return { ok: false, error: integrityErr };
    }

    const normalized = normalizeState(record.data);
    const backupDate =
      typeof record.backupDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.backupDate)
        ? record.backupDate
        : new Date().toISOString().slice(0, 10);
    const createdAt =
      typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString();
    const identityMode: BackupIdentityMode =
      record.identityMode === 'MOBILE' ? 'MOBILE' : 'EMAIL';

    return {
      ok: true,
      envelope: {
        format: BACKUP_FORMAT_VERSION,
        backupDate,
        createdAt,
        identityMode,
        profileEmail:
          typeof record.profileEmail === 'string'
            ? record.profileEmail
            : normalized.profile.emailAddress,
        registeredMobile:
          typeof record.registeredMobile === 'string'
            ? record.registeredMobile
            : normalized.profile.mobileNumber,
        companyName:
          typeof record.companyName === 'string'
            ? record.companyName
            : normalized.profile.companyName,
        summary: computeBackupSummary(normalized),
        data: normalized,
      },
    };
  }

  // Case 2: Legacy raw DatabaseState export (for backward compatibility)
  if (isValidState(parsed)) {
    const integrityErr = validateDatabaseRecordsIntegrity(parsed);
    if (integrityErr) {
      return { ok: false, error: integrityErr };
    }

    const normalized = normalizeState(parsed);
    const today = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      envelope: createBackupEnvelope(
        normalized,
        today,
        normalized.backupSettings?.identityMode ?? 'EMAIL',
      ),
    };
  }

  return {
    ok: false,
    error: 'Unrecognized backup file format. Please select a valid KaratLedger JSON backup.',
  };
}

function isValidMetal(val: unknown): val is 'GOLD' | 'SILVER' {
  return val === 'GOLD' || val === 'SILVER';
}

function isFiniteNonNeg(val: unknown): boolean {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function validateDatabaseRecordsIntegrity(state: DatabaseState): string | null {
  for (const tx of state.goldsmithTransactions) {
    if (
      !tx ||
      !isValidMetal(tx.metalType) ||
      (tx.transactionType !== 'DEBIT' && tx.transactionType !== 'CREDIT') ||
      !isFiniteNonNeg(tx.weight)
    ) {
      return 'Backup contains an invalid goldsmith ledger transaction.';
    }
  }
  if (Array.isArray(state.dieCuttingRecords)) {
    for (const die of state.dieCuttingRecords) {
      if (
        !die ||
        !isValidMetal(die.metalType) ||
        !isFiniteNonNeg(die.metalIssued) ||
        !isFiniteNonNeg(die.metalReceived) ||
        !isFiniteNonNeg(die.amountRupees)
      ) {
        return 'Backup contains an invalid die cutting record.';
      }
    }
  }
  for (const mach of state.machiningRecords) {
    if (!mach || !isValidMetal(mach.metalType)) {
      return 'Backup contains an invalid machining & enamel record.';
    }
    const legacy = mach as unknown as { weightGone?: unknown; weightArrived?: unknown };
    const isNewSchema = mach.transactionType === 'DEBIT' || mach.transactionType === 'CREDIT';
    if (isNewSchema) {
      if (
        !isFiniteNonNeg(mach.weightIssued) ||
        !isFiniteNonNeg(mach.enamelWeight) ||
        !isFiniteNonNeg(mach.totalWeightReceived) ||
        !isFiniteNonNeg(mach.wastageWeight) ||
        !isFiniteNonNeg(mach.dustWeight)
      ) {
        return 'Backup contains an invalid machining & enamel record.';
      }
    } else if (!isFiniteNonNeg(legacy.weightGone) || !isFiniteNonNeg(legacy.weightArrived)) {
      return 'Backup contains an invalid machining & enamel record.';
    }
  }
  return null;
}

/**
 * Formats byte counts cleanly for display in the backup list.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Returns the Google Sign-In login_hint string based on the selected backup identity mode.
 */
export function resolveBackupLoginHint(
  identityMode: BackupIdentityMode,
  profileEmail: string,
  registeredMobile: string,
): string | undefined {
  if (identityMode === 'EMAIL') {
    const email = profileEmail.trim();
    return email.includes('@') ? email : undefined;
  }
  const digits = registeredMobile.trim();
  return digits.length >= 7 ? digits : undefined;
}
