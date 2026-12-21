import type {
  DatabaseState,
  DieCutter,
  DieCuttingRecord,
  MachiningRecord,
  MachiningShop,
} from '../types/models';
import {
  createBlankInitialState,
  createDefaultDieCutters,
  createDefaultMachiningShops,
  createDemoSeedState,
} from './seed';
import { SCHEMA_VERSION } from './schema';

const STORAGE_KEY = 'karatledger_offline_db_v1';
const IDB_NAME = 'KaratLedgerOfflineDB';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'state';

export const DEFAULT_BACKUP_SETTINGS = {
  identityMode: 'EMAIL' as const,
  retentionDays: 5 as const,
  lastBackupAt: null,
  lastBackupDate: null,
  lastBackupAccount: null,
  lastBackupFileName: null,
};

export function isValidState(parsed: unknown): parsed is DatabaseState {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as Partial<DatabaseState> & { enamelRecords?: unknown };
  return (
    typeof candidate.schemaVersion === 'number' &&
    Boolean(candidate.profile) &&
    typeof candidate.profile?.companyName === 'string' &&
    typeof candidate.profile?.mobileNumber === 'string' &&
    Array.isArray(candidate.masterItems) &&
    Array.isArray(candidate.masterCaratages) &&
    Array.isArray(candidate.goldsmiths) &&
    Array.isArray(candidate.goldsmithTransactions) &&
    Array.isArray(candidate.machiningRecords) &&
    (candidate.machiningShops === undefined || Array.isArray(candidate.machiningShops)) &&
    (candidate.enamelRecords === undefined || Array.isArray(candidate.enamelRecords)) &&
    (candidate.dieCutters === undefined || Array.isArray(candidate.dieCutters)) &&
    (candidate.dieCuttingRecords === undefined || Array.isArray(candidate.dieCuttingRecords))
  );
}

interface LegacyMachiningRecordLike extends Partial<MachiningRecord> {
  weightGone?: number;
  weightArrived?: number;
}

export function normalizeState(state: DatabaseState): DatabaseState {
  const nowIso = new Date().toISOString();
  const rawRecords = Array.isArray(state.dieCuttingRecords) ? state.dieCuttingRecords : [];

  // Normalize die cutters list (preserve saved list or bootstrap defaults + any vendor names in records)
  const existingCutters: DieCutter[] =
    Array.isArray(state.dieCutters) && state.dieCutters.length > 0
      ? state.dieCutters
      : createDefaultDieCutters(nowIso);
  const cutterByLower = new Map<string, DieCutter>(
    existingCutters.map((c) => [c.name.trim().toLowerCase(), c]),
  );
  for (const rec of rawRecords) {
    const vName = typeof rec.vendorName === 'string' ? rec.vendorName.trim() : '';
    if (vName && !cutterByLower.has(vName.toLowerCase())) {
      const added: DieCutter = {
        id: `dc-${vName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: vName,
        createdAt: rec.createdAt || nowIso,
      };
      cutterByLower.set(vName.toLowerCase(), added);
    }
  }
  const dieCutters = Array.from(cutterByLower.values());

  // Normalize Die Cutting records into single-ID PENDING -> COMPLETED lifecycle
  // (also merges legacy v4/v5 paired CREDIT rows having issuedTransactionId into their parent DEBIT row)
  const rawDieMap = new Map<string, DieCuttingRecord>();
  const legacyDieCredits: DieCuttingRecord[] = [];
  const dieOrder: string[] = [];

  for (const rec of rawRecords) {
    const vendorName = typeof rec.vendorName === 'string' ? rec.vendorName.trim() : '';
    const matchedCutter = cutterByLower.get(vendorName.toLowerCase());
    const metalIssued =
      typeof rec.metalIssued === 'number' && Number.isFinite(rec.metalIssued)
        ? rec.metalIssued
        : 0;
    const metalReceived =
      typeof rec.metalReceived === 'number' && Number.isFinite(rec.metalReceived)
        ? rec.metalReceived
        : 0;

    const explicitStatus =
      rec.status === 'PENDING' || rec.status === 'COMPLETED' ? rec.status : null;
    const isCompleted =
      explicitStatus === 'COMPLETED' ||
      (explicitStatus === null && (rec.transactionType === 'CREDIT' || metalReceived > 0));
    const status: 'PENDING' | 'COMPLETED' = isCompleted ? 'COMPLETED' : 'PENDING';
    const transactionType: 'DEBIT' | 'CREDIT' = isCompleted ? 'CREDIT' : 'DEBIT';

    const weight =
      typeof rec.weight === 'number' && Number.isFinite(rec.weight) && rec.weight > 0
        ? rec.weight
        : isCompleted
          ? metalReceived || metalIssued
          : metalIssued || metalReceived;

    const amountRupees =
      isCompleted &&
      typeof rec.amountRupees === 'number' &&
      Number.isFinite(rec.amountRupees) &&
      rec.amountRupees >= 0
        ? rec.amountRupees
        : 0;

    const issuedTransactionId =
      typeof rec.issuedTransactionId === 'string' && rec.issuedTransactionId.trim().length > 0
        ? rec.issuedTransactionId.trim()
        : undefined;

    const receivedDate = isCompleted
      ? typeof rec.receivedDate === 'string' && rec.receivedDate.trim().length > 0
        ? rec.receivedDate.trim()
        : rec.recordDate || nowIso.slice(0, 10)
      : undefined;
    const receivedAt = isCompleted
      ? typeof rec.receivedAt === 'string' && rec.receivedAt.trim().length > 0
        ? rec.receivedAt.trim()
        : rec.createdAt || nowIso
      : undefined;

    const normalizedRec: DieCuttingRecord = {
      ...rec,
      status,
      issuedTransactionId: undefined,
      dieCutterId: rec.dieCutterId || matchedCutter?.id,
      vendorName,
      transactionType,
      weight,
      metalIssued,
      metalReceived: isCompleted ? metalReceived : 0,
      weightDifference: Number((metalIssued - (isCompleted ? metalReceived : 0)).toFixed(3)),
      amountRupees,
      notes: typeof rec.notes === 'string' ? rec.notes : '',
      receiveNotes:
        typeof rec.receiveNotes === 'string' && rec.receiveNotes.trim().length > 0
          ? rec.receiveNotes.trim()
          : undefined,
      recordDate: rec.recordDate || nowIso.slice(0, 10),
      createdAt: rec.createdAt || nowIso,
      receivedDate,
      receivedAt,
    };

    if (isCompleted && issuedTransactionId && metalIssued === 0) {
      legacyDieCredits.push({ ...normalizedRec, issuedTransactionId });
    } else {
      rawDieMap.set(normalizedRec.transactionId, normalizedRec);
      dieOrder.push(normalizedRec.transactionId);
    }
  }

  for (const credit of legacyDieCredits) {
    const parentId = credit.issuedTransactionId;
    const parent = parentId ? rawDieMap.get(parentId) : undefined;
    if (parent) {
      const mergedIssued = parent.metalIssued;
      const mergedReceived = credit.metalReceived;
      rawDieMap.set(parent.transactionId, {
        ...parent,
        status: 'COMPLETED',
        transactionType: 'CREDIT',
        weight: mergedReceived,
        metalIssued: mergedIssued,
        metalReceived: mergedReceived,
        weightDifference: Number((mergedIssued - mergedReceived).toFixed(3)),
        amountRupees: credit.amountRupees,
        receiveNotes: credit.receiveNotes || credit.notes || undefined,
        receivedDate: credit.receivedDate || credit.recordDate,
        receivedAt: credit.receivedAt || credit.createdAt,
      });
    } else {
      // Orphan legacy credit without a parent debit row
      const standalone: DieCuttingRecord = {
        ...credit,
        issuedTransactionId: undefined,
      };
      rawDieMap.set(standalone.transactionId, standalone);
      dieOrder.push(standalone.transactionId);
    }
  }

  const dieCuttingRecords: DieCuttingRecord[] = dieOrder
    .map((id) => rawDieMap.get(id))
    .filter((r): r is DieCuttingRecord => Boolean(r));

  // Normalize Machining Shops & Combined Machining/Enamel records (single-ID PENDING -> COMPLETED lifecycle)
  const existingShops: MachiningShop[] =
    Array.isArray(state.machiningShops) && state.machiningShops.length > 0
      ? state.machiningShops
      : createDefaultMachiningShops(nowIso);
  const shopByLower = new Map<string, MachiningShop>(
    existingShops.map((s) => [s.name.trim().toLowerCase(), s]),
  );

  const rawMachining = Array.isArray(state.machiningRecords)
    ? (state.machiningRecords as LegacyMachiningRecordLike[])
    : [];

  for (const rec of rawMachining) {
    const sName = typeof rec.shopName === 'string' ? rec.shopName.trim() : '';
    if (sName && !shopByLower.has(sName.toLowerCase())) {
      shopByLower.set(sName.toLowerCase(), {
        id: `ms-${sName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: sName,
        createdAt: rec.createdAt || nowIso,
      });
    }
  }
  const machiningShops = Array.from(shopByLower.values());
  const defaultShop = machiningShops[0] ?? {
    id: 'ms-mahalaxmi',
    name: 'Shree Mahalaxmi CNC & Meena',
    createdAt: nowIso,
  };

  const defaultGoldCarat =
    state.masterCaratages.find((c) => c.metalType === 'GOLD')?.name || '22K (916)';
  const defaultSilverCarat =
    state.masterCaratages.find((c) => c.metalType === 'SILVER')?.name || '92.5 Sterling Silver';

  const rawMachMap = new Map<string, MachiningRecord>();
  const legacyMachCredits: MachiningRecord[] = [];
  const machOrder: string[] = [];

  for (const rec of rawMachining) {
    const metalType = rec.metalType === 'SILVER' ? 'SILVER' : 'GOLD';
    const rawShopName =
      typeof rec.shopName === 'string' && rec.shopName.trim().length > 0
        ? rec.shopName.trim()
        : defaultShop.name;
    const matchedShop = shopByLower.get(rawShopName.toLowerCase());
    const carat =
      typeof rec.carat === 'string' && rec.carat.trim().length > 0
        ? rec.carat.trim()
        : metalType === 'GOLD'
          ? defaultGoldCarat
          : defaultSilverCarat;

    const txId = rec.transactionId || `MCH-${Date.now()}`;

    // v4/v5/v6 schema with transactionType or status
    if (
      rec.status === 'PENDING' ||
      rec.status === 'COMPLETED' ||
      rec.transactionType === 'DEBIT' ||
      rec.transactionType === 'CREDIT'
    ) {
      const explicitStatus =
        rec.status === 'PENDING' || rec.status === 'COMPLETED' ? rec.status : null;
      const totalWeightReceivedVal =
        typeof rec.totalWeightReceived === 'number' && Number.isFinite(rec.totalWeightReceived)
          ? rec.totalWeightReceived
          : 0;
      const isCompleted =
        explicitStatus === 'COMPLETED' ||
        (explicitStatus === null && (rec.transactionType === 'CREDIT' || totalWeightReceivedVal > 0));
      const status: 'PENDING' | 'COMPLETED' = isCompleted ? 'COMPLETED' : 'PENDING';
      const transactionType: 'DEBIT' | 'CREDIT' = isCompleted ? 'CREDIT' : 'DEBIT';

      const weightIssued =
        typeof rec.weightIssued === 'number' && Number.isFinite(rec.weightIssued)
          ? rec.weightIssued
          : 0;
      const enamelWeight =
        isCompleted && typeof rec.enamelWeight === 'number' && Number.isFinite(rec.enamelWeight)
          ? rec.enamelWeight
          : 0;
      const totalWeightReceived = isCompleted ? totalWeightReceivedVal : 0;
      const wastageWeight =
        isCompleted && typeof rec.wastageWeight === 'number' && Number.isFinite(rec.wastageWeight)
          ? rec.wastageWeight
          : 0;
      const dustWeight =
        isCompleted && typeof rec.dustWeight === 'number' && Number.isFinite(rec.dustWeight)
          ? rec.dustWeight
          : 0;

      const issuedTransactionId =
        typeof rec.issuedTransactionId === 'string' && rec.issuedTransactionId.trim().length > 0
          ? rec.issuedTransactionId.trim()
          : undefined;

      const receivedDate = isCompleted
        ? typeof rec.receivedDate === 'string' && rec.receivedDate.trim().length > 0
          ? rec.receivedDate.trim()
          : rec.recordDate || nowIso.slice(0, 10)
        : undefined;
      const receivedAt = isCompleted
        ? typeof rec.receivedAt === 'string' && rec.receivedAt.trim().length > 0
          ? rec.receivedAt.trim()
          : rec.createdAt || nowIso
        : undefined;

      const normalizedRec: MachiningRecord = {
        transactionId: txId,
        status,
        issuedTransactionId: undefined,
        shopId: rec.shopId || matchedShop?.id,
        shopName: rawShopName,
        transactionType,
        metalType,
        itemName: rec.itemName || 'Ring',
        carat,
        weightIssued,
        enamelWeight,
        totalWeightReceived,
        wastageWeight,
        dustWeight,
        notes: typeof rec.notes === 'string' ? rec.notes : '',
        receiveNotes:
          typeof rec.receiveNotes === 'string' && rec.receiveNotes.trim().length > 0
            ? rec.receiveNotes.trim()
            : undefined,
        recordDate: rec.recordDate || nowIso.slice(0, 10),
        createdAt: rec.createdAt || nowIso,
        receivedDate,
        receivedAt,
      };

      if (isCompleted && issuedTransactionId && weightIssued === 0) {
        legacyMachCredits.push({ ...normalizedRec, issuedTransactionId });
      } else {
        rawMachMap.set(normalizedRec.transactionId, normalizedRec);
        machOrder.push(normalizedRec.transactionId);
      }
      continue;
    }

    // Legacy v1-v3 machining record migration (had weightGone/weightArrived)
    const legacyArrived =
      typeof rec.weightArrived === 'number' && Number.isFinite(rec.weightArrived)
        ? rec.weightArrived
        : 0;
    const legacyGone =
      typeof rec.weightGone === 'number' && Number.isFinite(rec.weightGone) ? rec.weightGone : 0;
    const legacyWastage =
      typeof rec.wastageWeight === 'number' && Number.isFinite(rec.wastageWeight)
        ? rec.wastageWeight
        : 0;
    const legacyDust =
      typeof rec.dustWeight === 'number' && Number.isFinite(rec.dustWeight) ? rec.dustWeight : 0;

    const isLegacyCompleted = legacyArrived > 0;
    const legacyRec: MachiningRecord = {
      transactionId: txId,
      status: isLegacyCompleted ? 'COMPLETED' : 'PENDING',
      shopId: matchedShop?.id || defaultShop.id,
      shopName: rawShopName,
      transactionType: isLegacyCompleted ? 'CREDIT' : 'DEBIT',
      metalType,
      itemName: rec.itemName || 'Ring',
      carat,
      weightIssued: legacyGone,
      enamelWeight: 0,
      totalWeightReceived: isLegacyCompleted ? legacyArrived : 0,
      wastageWeight: isLegacyCompleted ? legacyWastage : 0,
      dustWeight: isLegacyCompleted ? legacyDust : 0,
      notes: typeof rec.notes === 'string' ? rec.notes : '',
      recordDate: rec.recordDate || nowIso.slice(0, 10),
      createdAt: rec.createdAt || nowIso,
      receivedDate: isLegacyCompleted ? rec.recordDate || nowIso.slice(0, 10) : undefined,
      receivedAt: isLegacyCompleted ? rec.createdAt || nowIso : undefined,
    };

    rawMachMap.set(legacyRec.transactionId, legacyRec);
    machOrder.push(legacyRec.transactionId);
  }

  for (const credit of legacyMachCredits) {
    const parentId = credit.issuedTransactionId;
    const parent = parentId ? rawMachMap.get(parentId) : undefined;
    if (parent) {
      rawMachMap.set(parent.transactionId, {
        ...parent,
        status: 'COMPLETED',
        transactionType: 'CREDIT',
        enamelWeight: credit.enamelWeight,
        totalWeightReceived: credit.totalWeightReceived,
        wastageWeight: credit.wastageWeight,
        dustWeight: credit.dustWeight,
        receiveNotes: credit.receiveNotes || credit.notes || undefined,
        receivedDate: credit.receivedDate || credit.recordDate,
        receivedAt: credit.receivedAt || credit.createdAt,
      });
    } else {
      const standalone: MachiningRecord = {
        ...credit,
        issuedTransactionId: undefined,
      };
      rawMachMap.set(standalone.transactionId, standalone);
      machOrder.push(standalone.transactionId);
    }
  }

  const machiningRecords: MachiningRecord[] = machOrder
    .map((id) => rawMachMap.get(id))
    .filter((r): r is MachiningRecord => Boolean(r));

  return {
    schemaVersion: SCHEMA_VERSION,
    profile: state.profile,
    backupSettings: {
      ...DEFAULT_BACKUP_SETTINGS,
      ...(state.backupSettings ?? {}),
      retentionDays: 5,
    },
    masterItems: state.masterItems,
    masterCaratages: state.masterCaratages,
    goldsmiths: state.goldsmiths,
    goldsmithTransactions: state.goldsmithTransactions.map((tx) => {
      const isDebit = tx.transactionType === 'DEBIT';
      const ornamentName =
        isDebit && typeof tx.ornamentName === 'string' ? tx.ornamentName.trim() : '';
      const workStatus =
        isDebit && ornamentName
          ? tx.workStatus === 'FINISHED'
            ? 'FINISHED'
            : 'WIP'
          : undefined;
      return {
        ...tx,
        ornamentName: ornamentName || undefined,
        workStatus,
        wastageWeight:
          tx.transactionType === 'CREDIT' &&
          typeof tx.wastageWeight === 'number' &&
          Number.isFinite(tx.wastageWeight)
            ? tx.wastageWeight
            : 0,
      };
    }),
    dieCutters,
    dieCuttingRecords,
    machiningShops,
    machiningRecords,
  };
}

/**
 * Loads database synchronously from localStorage cache for zero-latency first paint.
 */
export function loadDatabaseSync(): DatabaseState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isValidState(parsed)) {
        return normalizeState(parsed);
      }
    }
  } catch {
    // Fallback to blank initial state if storage is unavailable or corrupted
  }
  return createBlankInitialState();
}

/**
 * Persists database state both synchronously to localStorage and asynchronously
 * to IndexedDB for durable offline-first mobile/tablet storage (including base64 photos).
 */
export function persistDatabase(state: DatabaseState): void {
  const nextState: DatabaseState = {
    ...state,
    schemaVersion: SCHEMA_VERSION,
  };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
  } catch {
    // If localStorage quota is hit by very large photos, IndexedDB still holds the full state
  }

  void persistToIndexedDB(nextState);
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistToIndexedDB(state: DatabaseState): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(state, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function hydrateFromIndexedDB(): Promise<DatabaseState | null> {
  const db = await openIdb();
  if (!db) return null;
  try {
    return await new Promise<DatabaseState | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        if (isValidState(req.result)) {
          resolve(normalizeState(req.result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

export function resetToBlankDatabase(): DatabaseState {
  const blank = createBlankInitialState();
  persistDatabase(blank);
  return blank;
}

export function loadDemoDatabase(
  overrideProfile?: Partial<DatabaseState['profile']>,
): DatabaseState {
  const seeded = createDemoSeedState(overrideProfile);
  persistDatabase(seeded);
  return seeded;
}
