import type { GoldsmithTransaction } from '../types/models';
import type {
  KarigarAccountSync,
  KarigarBackupEnvelope,
  KarigarReturnRecord,
  MaterialDemandRecord,
  MaterialDispatchRecord,
} from '../types/karigarSync';
import {
  formatWeight,
  fromMilligrams,
  generateDateTimeId,
  getTodayIsoDate,
  subtractWeights,
  toMilligrams,
} from './precision';

const OTP_VALIDITY_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Normalizes a phone/mobile number to a clean comparable digit string.
 * Strips formatting and leading Indian country prefixes (+91 / 0091 / leading 0).
 */
export function normalizeLoginPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 13 && digits.startsWith('091')) return digits.slice(3);
  if (digits.length === 14 && digits.startsWith('0091')) return digits.slice(4);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

/**
 * Formats a phone number with country code for wa.me links (defaults to +91 for 10-digit numbers).
 */
export function toInternationalWhatsAppDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.startsWith('00')) return digits.slice(2);
  return digits;
}

/**
 * Generates a 6-digit numeric OTP controlled by the workshop owner.
 */
export function generateOwnerOtp(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return String(100000 + (buf[0] % 900000));
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function createOtpExpiryIso(nowMs: number = Date.now()): string {
  return new Date(nowMs + OTP_VALIDITY_MS).toISOString();
}

/**
 * Validates an owner-issued OTP against stored OTP and expiry timestamp.
 */
export function isOtpValid(
  enteredOtp: string,
  storedOtp: string | undefined,
  expiresAtIso: string,
  nowMs: number = Date.now(),
): boolean {
  const cleanEntered = enteredOtp.replace(/\D/g, '');
  const cleanStored = (storedOtp ?? '').replace(/\D/g, '');
  if (cleanEntered.length !== 6 || cleanStored.length !== 6) return false;
  if (cleanEntered !== cleanStored) return false;
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return false;
  return nowMs <= expiresMs;
}

/**
 * Computes a deterministic 64-char SHA-256 hex invite document ID from phone + OTP.
 * Because Firestore forbids `list` on `/otpInvites`, only someone who knows both the
 * phone number and the exact owner-generated OTP can compute and fetch this invite.
 */
export async function computeOtpInviteId(phone: string, otp: string): Promise<string> {
  const canonical = `KL_OTP_V1:${normalizeLoginPhone(phone)}:${otp.replace(/\D/g, '')}`;
  const data = new TextEncoder().encode(canonical);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback for non-secure contexts without crypto.subtle
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < data.length; i++) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= data[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}${(h1 ^ h2)
    .toString(16)
    .padStart(8, '0')}${(h1 + h2).toString(16).padStart(8, '0')}`;
}

/**
 * Calculates exact 3-decimal weight difference: issuedWeight - observedWeight.
 * Positive means karigar measured LESS than issued; negative means MORE than issued.
 */
export function calculateWeightDiscrepancy(
  issuedWeight: number,
  observedWeight: number,
): number {
  return subtractWeights(issuedWeight, observedWeight);
}

/**
 * Enforces strict Karigar profile edit permissions:
 * Karigars can ONLY update address, whatsappNumber, and emailId.
 * Name, mobileNumber (Login ID), and photoDataUrl (owner-supplied) are strictly immutable.
 */
export function sanitizeKarigarSelfProfileUpdate(
  current: KarigarAccountSync,
  patch: {
    address?: string;
    whatsappNumber?: string;
    emailId?: string;
    mobileNumber?: string;
    photoDataUrl?: string | null;
    name?: string;
  },
  nowIso: string = new Date().toISOString(),
): KarigarAccountSync {
  const nextAddress =
    typeof patch.address === 'string' && patch.address.trim().length > 0
      ? patch.address.trim().slice(0, 400)
      : current.address;
  const nextWhatsApp =
    typeof patch.whatsappNumber === 'string'
      ? patch.whatsappNumber.trim().slice(0, 30)
      : current.whatsappNumber;
  const nextEmail =
    typeof patch.emailId === 'string'
      ? patch.emailId.trim().slice(0, 200)
      : current.emailId;

  return {
    ...current,
    // Strictly preserve owner-controlled identity fields
    name: current.name,
    mobileNumber: current.mobileNumber,
    photoDataUrl: current.photoDataUrl,
    ownerUid: current.ownerUid,
    karigarId: current.karigarId,
    // Apply only karigar-editable fields
    address: nextAddress,
    whatsappNumber: nextWhatsApp,
    emailId: nextEmail,
    updatedAt: nowIso,
  };
}

export function buildKarigarAppInstallUrl(origin: string, mobileNumber?: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const phone = mobileNumber ? normalizeLoginPhone(mobileNumber) : '';
  return phone
    ? `${cleanOrigin}/karigar.html?phone=${encodeURIComponent(phone)}`
    : `${cleanOrigin}/karigar.html`;
}

export function buildKarigarInviteMessage(params: {
  companyName: string;
  karigarName: string;
  mobileNumber: string;
  otp: string;
  appUrl: string;
}): string {
  const loginId = normalizeLoginPhone(params.mobileNumber) || params.mobileNumber.trim();
  return [
    `Namaste ${params.karigarName},`,
    `You have been registered as a Karigar with ${params.companyName} on KaratLedger.`,
    ``,
    `1. Install the Karigar App on your phone:`,
    params.appUrl,
    ``,
    `2. Sign in using:`,
    `Login ID (Phone): ${loginId}`,
    `Owner OTP: ${params.otp}`,
    ``,
    `After login, add your WhatsApp number & Email ID for transaction alerts and backups.`,
  ].join('\n');
}

export function buildWhatsAppDeepLink(phone: string, message: string): string {
  const intl = toInternationalWhatsAppDigits(phone);
  if (!intl) return '';
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}

export function buildSmsDeepLink(phone: string, message: string): string {
  const clean = phone.replace(/[^\d+]/g, '');
  if (!clean) return '';
  return `sms:${clean}?body=${encodeURIComponent(message)}`;
}

export function buildMailtoLink(email: string, subject: string, body: string): string {
  const clean = email.trim();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return '';
  return `mailto:${encodeURIComponent(clean)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function buildMaterialIssueAlertText(
  companyName: string,
  dispatch: MaterialDispatchRecord,
): string {
  return [
    `${companyName} issued material to you:`,
    `Ref: ${dispatch.transactionId}`,
    `Metal: ${dispatch.metalType} (${dispatch.carat})`,
    `Item: ${dispatch.itemName}${dispatch.ornamentName ? ` for ${dispatch.ornamentName}` : ''}`,
    `Issued Weight: ${formatWeight(dispatch.issuedWeight)}`,
    `Please check physical weight & carat in your Karigar App to Accept, Reject, or report a Weight Difference.`,
  ].join('\n');
}

export function buildReturnVerifiedAlertText(
  companyName: string,
  ret: KarigarReturnRecord,
): string {
  const wastageChanged = toMilligrams(ret.ownerVerifiedWastage) !== toMilligrams(ret.karigarWastage);
  return [
    `${companyName} verified your returned item:`,
    `Item: ${ret.itemName} (${ret.metalType} ${ret.carat})`,
    `Verified Weight: ${formatWeight(ret.ownerVerifiedWeight)}`,
    `Verified Wastage: ${formatWeight(ret.ownerVerifiedWastage)}${
      wastageChanged ? ` (revised from ${formatWeight(ret.karigarWastage)})` : ''
    }`,
    ret.ownerNotes ? `Note: ${ret.ownerNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Converts an owner-verified KarigarReturnRecord into a GoldsmithTransaction CREDIT entry,
 * respecting Owner's verified weight and verified wastage (with 3-decimal mg precision).
 */
export function buildVerifiedReturnCreditTx(
  ret: KarigarReturnRecord,
  ownerVerifiedWeight: number,
  ownerVerifiedWastage: number,
  ownerNotes: string,
  existingTxIds: string[],
  now: Date = new Date(),
): GoldsmithTransaction {
  const safeWeight = fromMilligrams(toMilligrams(ownerVerifiedWeight));
  const safeWastage = fromMilligrams(toMilligrams(ownerVerifiedWastage));
  const transactionId = generateDateTimeId('GS', now, existingTxIds);
  const noteParts: string[] = [];
  if (ret.karigarNotes.trim()) noteParts.push(`Karigar: ${ret.karigarNotes.trim()}`);
  if (toMilligrams(ret.karigarWastage) !== toMilligrams(safeWastage)) {
    noteParts.push(
      `Wastage adjusted ${formatWeight(ret.karigarWastage)} -> ${formatWeight(safeWastage)}`,
    );
  }
  if (ownerNotes.trim()) noteParts.push(ownerNotes.trim());

  return {
    transactionId,
    goldsmithId: ret.karigarId,
    transactionType: 'CREDIT',
    metalType: ret.metalType,
    itemName: ret.itemName,
    weight: safeWeight,
    wastageWeight: safeWastage,
    carat: ret.carat,
    notes: noteParts.join(' · ') || 'Verified from Karigar App',
    transactionDate: getTodayIsoDate(now),
    createdAt: now.toISOString(),
  };
}

/**
 * Builds a Karigar-side personal backup envelope containing only that karigar's records.
 */
export function buildKarigarBackupEnvelope(
  karigar: KarigarAccountSync,
  dispatches: MaterialDispatchRecord[],
  returns: KarigarReturnRecord[],
  demands: MaterialDemandRecord[],
  nowIso: string = new Date().toISOString(),
): KarigarBackupEnvelope {
  return {
    format: 'KARATLEDGER_KARIGAR_BACKUP_V1',
    exportedAt: nowIso,
    karigarName: karigar.name,
    mobileNumber: karigar.mobileNumber,
    whatsappNumber: karigar.whatsappNumber,
    emailId: karigar.emailId,
    address: karigar.address,
    companyName: karigar.companyName,
    dispatches: dispatches.filter((d) => d.karigarId === karigar.karigarId),
    returns: returns.filter((r) => r.karigarId === karigar.karigarId),
    demands: demands.filter((m) => m.karigarId === karigar.karigarId),
  };
}

export function validateKarigarBackupEnvelope(raw: unknown): raw is KarigarBackupEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<KarigarBackupEnvelope>;
  return (
    obj.format === 'KARATLEDGER_KARIGAR_BACKUP_V1' &&
    typeof obj.karigarName === 'string' &&
    typeof obj.mobileNumber === 'string' &&
    Array.isArray(obj.dispatches) &&
    Array.isArray(obj.returns) &&
    Array.isArray(obj.demands)
  );
}
