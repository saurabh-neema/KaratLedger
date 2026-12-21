/**
 * Precision weight arithmetic (3 decimal places = integer milligrams)
 * and deterministic auto-ID generators for jewellery manufacturing ledgers.
 */

export function toMilligrams(grams: number): number {
  if (!Number.isFinite(grams)) return 0;
  return Math.round(grams * 1000);
}

export function fromMilligrams(mg: number): number {
  return Math.round(mg) / 1000;
}

export function roundWeight(grams: number): number {
  return fromMilligrams(toMilligrams(grams));
}

export function addWeights(...values: number[]): number {
  const totalMg = values.reduce((acc, v) => acc + toMilligrams(v), 0);
  return fromMilligrams(totalMg);
}

export function subtractWeights(a: number, b: number): number {
  return fromMilligrams(toMilligrams(a) - toMilligrams(b));
}

export function formatWeight(grams: number, includeUnit = true): string {
  const normalized = roundWeight(grams);
  const formatted = normalized.toFixed(3);
  return includeUnit ? `${formatted} g` : formatted;
}

export function formatSignedWeight(grams: number, includeUnit = true): string {
  const normalized = roundWeight(grams);
  const sign = normalized > 0 ? '+' : '';
  const formatted = `${sign}${normalized.toFixed(3)}`;
  return includeUnit ? `${formatted} g` : formatted;
}

export function parseWeightInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundWeight(num);
}

export function isValidDecimalWeightInput(raw: string): boolean {
  if (raw === '') return true;
  return /^\d*(\.\d{0,3})?$/.test(raw);
}

export interface MachiningReceiptSummary {
  netMetalReceived: number; // totalWeightReceived - enamelWeight
  metalAccounted: number; // netMetalReceived + wastageWeight + dustWeight
}

/**
 * Combined Machining & Enamel Receipt Summary:
 * Subtracts enamel weight from total weight received to isolate net metal returned,
 * then adds wastage and dust returned to compute total metal accounted for.
 */
export function calculateMachiningReceiptSummary(
  enamelWeight: number,
  totalWeightReceived: number,
  wastageWeight: number,
  dustWeight: number,
): MachiningReceiptSummary {
  const netMetalReceived = subtractWeights(totalWeightReceived, enamelWeight);
  const metalAccounted = addWeights(netMetalReceived, wastageWeight, dustWeight);
  return {
    netMetalReceived,
    metalAccounted,
  };
}

/**
 * Die Cutting Metal Difference = Metal Issued - Metal Received (loss/wastage in grams)
 */
export function calculateDieCuttingDifference(metalIssued: number, metalReceived: number): number {
  return subtractWeights(metalIssued, metalReceived);
}

/**
 * Exact 2-decimal Indian Rupee (paise integer) arithmetic and formatting helpers
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function addRupees(...values: number[]): number {
  const totalPaise = values.reduce((acc, v) => acc + toPaise(v), 0);
  return fromPaise(totalPaise);
}

export function parseRupeesInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return fromPaise(toPaise(num));
}

export function isValidRupeesInput(raw: string): boolean {
  if (raw === '') return true;
  return /^\d*(\.\d{0,2})?$/.test(raw);
}

export function formatRupees(amount: number, includeSymbol = true): string {
  const normalized = fromPaise(toPaise(amount));
  const formatted = normalized.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return includeSymbol ? `₹${formatted}` : formatted;
}

export type TransactionIdPrefix = 'GS' | 'DIE' | 'MCH';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Auto-generates unique date-time IDs: PREFIX-YYYYMMDD-HHMMSS
 * If an ID collides within the same second in existingIds, advances by 1 second
 * to maintain strict uniqueness while preserving the exact requested format.
 */
export function generateDateTimeId(
  prefix: TransactionIdPrefix,
  date: Date = new Date(),
  existingIds: Iterable<string> = [],
): string {
  const used = new Set(existingIds);
  let cursor = new Date(date.getTime());

  for (let attempts = 0; attempts < 3600; attempts++) {
    const y = cursor.getFullYear();
    const m = pad2(cursor.getMonth() + 1);
    const d = pad2(cursor.getDate());
    const hh = pad2(cursor.getHours());
    const mm = pad2(cursor.getMinutes());
    const ss = pad2(cursor.getSeconds());
    const candidate = `${prefix}-${y}${m}${d}-${hh}${mm}${ss}`;
    if (!used.has(candidate)) {
      return candidate;
    }
    cursor = new Date(cursor.getTime() + 1000);
  }

  return `${prefix}-${Date.now()}`;
}

export function getTodayIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDisplayDateTime(isoTimestamp: string | undefined): string {
  if (!isoTimestamp) return '—';
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

export function formatCompactDateTime(isoTimestamp: string | undefined): string {
  if (!isoTimestamp) return '—';
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function daysUntilDate(targetIsoDate: string, fromIsoDate: string = getTodayIsoDate()): number {
  const [ty, tm, td] = targetIsoDate.split('-').map(Number);
  const [fy, fm, fd] = fromIsoDate.split('-').map(Number);
  const target = Date.UTC(ty, tm - 1, td);
  const from = Date.UTC(fy, fm - 1, fd);
  return Math.round((target - from) / (24 * 60 * 60 * 1000));
}
