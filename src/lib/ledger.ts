import type {
  DieCuttingRecord,
  Goldsmith,
  GoldsmithTransaction,
  MachiningRecord,
  MetalType,
  SummaryPeriod,
} from '../types/models';
import {
  addRupees,
  addWeights,
  calculateMachiningReceiptSummary,
  fromMilligrams,
  getTodayIsoDate,
  subtractWeights,
  toMilligrams,
} from './precision';

/**
 * STRICT METAL SEGREGATION INVARIANT:
 * Every balance, running ledger, statement, and summary filters exclusively
 * by a single `metalType` ('GOLD' or 'SILVER'). Gold and Silver weights are
 * never combined in any calculation.
 */

export interface LedgerEntryWithBalance {
  transaction: GoldsmithTransaction;
  debit: number;
  credit: number;
  wastage: number; // Allowed wastage (karigar salary), maintained separately on CREDIT entries
  runningBalance: number; // Combined metal running balance: Debit - (Credit + Wastage)
  caratRunningBalance: number; // Carat-wise running balance strictly for `transaction.carat`
}

export interface GoldsmithMetalSummary {
  metalType: MetalType;
  totalDebit: number;
  totalCredit: number;
  totalWastage: number; // Allowed wastage (karigar salary) maintained separately per metal
  netBalance: number; // totalDebit - totalCredit - totalWastage
  transactionCount: number;
}

export interface GoldsmithCaratSummary {
  carat: string;
  metalType: MetalType;
  issued: number; // Total DEBIT weight for this carat
  received: number; // Total CREDIT weight for this carat
  wastage: number; // Allowed wastage (karigar salary) on CREDIT entries for this carat
  pending: number; // issued - received - wastage (pending balance for this carat)
  transactionCount: number;
}

export interface GoldsmithCaratOpeningBalance {
  carat: string;
  openingBalance: number;
}

export interface GoldsmithStatement {
  goldsmithId: string;
  metalType: MetalType;
  startDate: string;
  endDate: string;
  openingBalance: number;
  openingBalancesByCarat: GoldsmithCaratOpeningBalance[]; // Carat-wise opening balances prior to startDate
  entries: LedgerEntryWithBalance[];
  periodDebit: number;
  periodCredit: number;
  periodWastage: number; // Allowed wastage (karigar salary) in the statement range
  closingBalance: number;
  caratBreakdown: GoldsmithCaratSummary[]; // Carat-wise issued, received, wastage & pending up to endDate
}

function getCreditWastage(tx: GoldsmithTransaction): number {
  return tx.transactionType === 'CREDIT' && tx.wastageWeight > 0 ? tx.wastageWeight : 0;
}

function compareTransactionsChronologically(
  a: GoldsmithTransaction,
  b: GoldsmithTransaction,
): number {
  if (a.transactionDate !== b.transactionDate) {
    return a.transactionDate.localeCompare(b.transactionDate);
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt.localeCompare(b.createdAt);
  }
  return a.transactionId.localeCompare(b.transactionId);
}

/**
 * Computes segregated summary totals for a specific goldsmith and a single metal.
 * Allowed wastage on Credit (Received) entries is maintained separately as karigar salary
 * and settles against the karigar's outstanding metal balance.
 */
export function computeGoldsmithMetalSummary(
  transactions: GoldsmithTransaction[],
  goldsmithId: string,
  metalType: MetalType,
): GoldsmithMetalSummary {
  const scoped = transactions.filter(
    (t) => t.goldsmithId === goldsmithId && t.metalType === metalType,
  );

  let debitMg = 0;
  let creditMg = 0;
  let wastageMg = 0;
  for (const tx of scoped) {
    if (tx.transactionType === 'DEBIT') {
      debitMg += toMilligrams(tx.weight);
    } else {
      creditMg += toMilligrams(tx.weight);
      wastageMg += toMilligrams(getCreditWastage(tx));
    }
  }

  return {
    metalType,
    totalDebit: fromMilligrams(debitMg),
    totalCredit: fromMilligrams(creditMg),
    totalWastage: fromMilligrams(wastageMg),
    netBalance: fromMilligrams(debitMg - creditMg - wastageMg),
    transactionCount: scoped.length,
  };
}

/**
 * Computes carat-wise Issued (Debit), Received (Credit), Allowed Wastage, and Pending balance
 * for a specific goldsmith and a single metal ('GOLD' or 'SILVER').
 * Never combines Gold and Silver caratages.
 */
export function computeGoldsmithCaratBreakdown(
  transactions: GoldsmithTransaction[],
  goldsmithId: string,
  metalType: MetalType,
  startDate?: string,
  endDate?: string,
): GoldsmithCaratSummary[] {
  const buckets = new Map<
    string,
    { issuedMg: number; receivedMg: number; wastageMg: number; transactionCount: number }
  >();

  for (const tx of transactions) {
    if (tx.goldsmithId !== goldsmithId) continue;
    if (tx.metalType !== metalType) continue;
    if (startDate && tx.transactionDate < startDate) continue;
    if (endDate && tx.transactionDate > endDate) continue;

    const caratKey = tx.carat.trim() || 'Unspecified';
    let entry = buckets.get(caratKey);
    if (!entry) {
      entry = { issuedMg: 0, receivedMg: 0, wastageMg: 0, transactionCount: 0 };
      buckets.set(caratKey, entry);
    }

    if (tx.transactionType === 'DEBIT') {
      entry.issuedMg += toMilligrams(tx.weight);
    } else {
      entry.receivedMg += toMilligrams(tx.weight);
      entry.wastageMg += toMilligrams(getCreditWastage(tx));
    }
    entry.transactionCount += 1;
  }

  return Array.from(buckets.entries())
    .map(([carat, data]) => ({
      carat,
      metalType,
      issued: fromMilligrams(data.issuedMg),
      received: fromMilligrams(data.receivedMg),
      wastage: fromMilligrams(data.wastageMg),
      pending: fromMilligrams(data.issuedMg - data.receivedMg - data.wastageMg),
      transactionCount: data.transactionCount,
    }))
    .sort((a, b) => {
      const pendingDiff = toMilligrams(b.pending) - toMilligrams(a.pending);
      if (pendingDiff !== 0) return pendingDiff;
      const issuedDiff = toMilligrams(b.issued) - toMilligrams(a.issued);
      if (issuedDiff !== 0) return issuedDiff;
      return a.carat.localeCompare(b.carat);
    });
}

/**
 * Builds the chronological metal-segregated running ledger for a goldsmith.
 * Optional `caratFilter` restricts entries and running balance to a single caratage.
 */
export function buildGoldsmithLedger(
  transactions: GoldsmithTransaction[],
  goldsmithId: string,
  metalType: MetalType,
  caratFilter?: string,
): LedgerEntryWithBalance[] {
  const normalizedCarat = caratFilter && caratFilter !== 'ALL' ? caratFilter.trim() : '';
  const scoped = transactions
    .filter((t) => {
      if (t.goldsmithId !== goldsmithId || t.metalType !== metalType) return false;
      if (normalizedCarat && (t.carat.trim() || 'Unspecified') !== normalizedCarat) return false;
      return true;
    })
    .slice()
    .sort(compareTransactionsChronologically);

  let runningMg = 0;
  const runningByCaratMg = new Map<string, number>();

  return scoped.map((tx) => {
    const wMg = toMilligrams(tx.weight);
    const wastage = getCreditWastage(tx);
    const wastageMg = toMilligrams(wastage);
    const debit = tx.transactionType === 'DEBIT' ? tx.weight : 0;
    const credit = tx.transactionType === 'CREDIT' ? tx.weight : 0;
    const deltaMg = tx.transactionType === 'DEBIT' ? wMg : -(wMg + wastageMg);

    runningMg += deltaMg;

    const caratKey = tx.carat.trim() || 'Unspecified';
    const nextCaratMg = (runningByCaratMg.get(caratKey) ?? 0) + deltaMg;
    runningByCaratMg.set(caratKey, nextCaratMg);

    return {
      transaction: tx,
      debit,
      credit,
      wastage,
      runningBalance: fromMilligrams(runningMg),
      caratRunningBalance: fromMilligrams(nextCaratMg),
    };
  });
}

/**
 * Builds a printable Account Statement filtered by Goldsmith, Metal, and Custom Date Range.
 * Accurately computes Opening Balance (overall and per caratage before startDate),
 * itemized Debit/Credit/Wastage entries with strict carat-wise running balances inside
 * [startDate, endDate], and Closing Balance + Carat-Wise Summary.
 */
export function buildGoldsmithStatement(
  transactions: GoldsmithTransaction[],
  goldsmithId: string,
  metalType: MetalType,
  startDate: string,
  endDate: string,
): GoldsmithStatement {
  const scoped = transactions
    .filter((t) => t.goldsmithId === goldsmithId && t.metalType === metalType)
    .slice()
    .sort(compareTransactionsChronologically);

  let openingMg = 0;
  const openingByCaratMg = new Map<string, number>();
  let periodDebitMg = 0;
  let periodCreditMg = 0;
  let periodWastageMg = 0;
  const periodTx: GoldsmithTransaction[] = [];

  for (const tx of scoped) {
    const wMg = toMilligrams(tx.weight);
    const wastageMg = toMilligrams(getCreditWastage(tx));
    const caratKey = tx.carat.trim() || 'Unspecified';
    if (startDate && tx.transactionDate < startDate) {
      const deltaMg = tx.transactionType === 'DEBIT' ? wMg : -(wMg + wastageMg);
      openingMg += deltaMg;
      openingByCaratMg.set(caratKey, (openingByCaratMg.get(caratKey) ?? 0) + deltaMg);
    } else if ((!startDate || tx.transactionDate >= startDate) && (!endDate || tx.transactionDate <= endDate)) {
      periodTx.push(tx);
    }
  }

  let runningMg = openingMg;
  const runningByCaratMg = new Map<string, number>(openingByCaratMg);

  const entries: LedgerEntryWithBalance[] = periodTx.map((tx) => {
    const wMg = toMilligrams(tx.weight);
    const wastage = getCreditWastage(tx);
    const wastageMg = toMilligrams(wastage);
    const debit = tx.transactionType === 'DEBIT' ? tx.weight : 0;
    const credit = tx.transactionType === 'CREDIT' ? tx.weight : 0;
    const deltaMg = tx.transactionType === 'DEBIT' ? wMg : -(wMg + wastageMg);

    if (tx.transactionType === 'DEBIT') {
      periodDebitMg += wMg;
    } else {
      periodCreditMg += wMg;
      periodWastageMg += wastageMg;
    }
    runningMg += deltaMg;

    const caratKey = tx.carat.trim() || 'Unspecified';
    const nextCaratMg = (runningByCaratMg.get(caratKey) ?? 0) + deltaMg;
    runningByCaratMg.set(caratKey, nextCaratMg);

    return {
      transaction: tx,
      debit,
      credit,
      wastage,
      runningBalance: fromMilligrams(runningMg),
      caratRunningBalance: fromMilligrams(nextCaratMg),
    };
  });

  const openingBalancesByCarat: GoldsmithCaratOpeningBalance[] = Array.from(
    openingByCaratMg.entries(),
  )
    .filter(([, mg]) => mg !== 0)
    .map(([carat, mg]) => ({ carat, openingBalance: fromMilligrams(mg) }))
    .sort((a, b) => a.carat.localeCompare(b.carat));

  const caratBreakdown = computeGoldsmithCaratBreakdown(
    transactions,
    goldsmithId,
    metalType,
    undefined,
    endDate || undefined,
  );

  return {
    goldsmithId,
    metalType,
    startDate,
    endDate,
    openingBalance: fromMilligrams(openingMg),
    openingBalancesByCarat,
    entries,
    periodDebit: fromMilligrams(periodDebitMg),
    periodCredit: fromMilligrams(periodCreditMg),
    periodWastage: fromMilligrams(periodWastageMg),
    closingBalance: fromMilligrams(runningMg),
    caratBreakdown,
  };
}

export interface DateRange {
  startDate: string;
  endDate: string;
  label: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getPeriodDateRange(period: SummaryPeriod, referenceIsoDate: string): DateRange {
  const [y, m, d] = referenceIsoDate.split('-').map(Number);
  const ref = new Date(y, m - 1, d);

  if (period === 'DAILY') {
    return {
      startDate: referenceIsoDate,
      endDate: referenceIsoDate,
      label: `Daily (${referenceIsoDate})`,
    };
  }

  if (period === 'WEEKLY') {
    const start = new Date(ref);
    start.setDate(ref.getDate() - 6);
    return {
      startDate: toIso(start),
      endDate: referenceIsoDate,
      label: `Last 7 Days (${toIso(start)} to ${referenceIsoDate})`,
    };
  }

  if (period === 'MONTHLY') {
    const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
    const end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
    return {
      startDate: toIso(start),
      endDate: toIso(end),
      label: ref.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
    };
  }

  // YEARLY
  const start = new Date(ref.getFullYear(), 0, 1);
  const end = new Date(ref.getFullYear(), 11, 31);
  return {
    startDate: toIso(start),
    endDate: toIso(end),
    label: `Year ${ref.getFullYear()}`,
  };
}

export interface KarigarWipItem {
  transaction: GoldsmithTransaction;
  goldsmithName: string;
}

export interface DieCuttingTotals {
  count: number;
  totalIssued: number;
  totalReceived: number;
  totalDifference: number; // totalIssued - totalReceived
  totalAmountRupees: number;
}

export function computeDieCuttingTotals(
  records: DieCuttingRecord[],
  metalType: MetalType,
  startDate?: string,
  endDate?: string,
  vendorName?: string,
): { filtered: DieCuttingRecord[]; totals: DieCuttingTotals } {
  const normalizedVendor = vendorName?.trim().toLowerCase() || '';
  const filtered = records
    .filter((r) => {
      if (r.metalType !== metalType) return false;
      if (startDate && r.recordDate < startDate) return false;
      if (endDate && r.recordDate > endDate) return false;
      if (normalizedVendor && r.vendorName.trim().toLowerCase() !== normalizedVendor) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.recordDate.localeCompare(a.recordDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const totalIssued = addWeights(...filtered.map((r) => r.metalIssued));
  const totalReceived = addWeights(
    ...filtered.map((r) => (r.status === 'COMPLETED' ? r.metalReceived : 0)),
  );
  const totalDifference = subtractWeights(totalIssued, totalReceived);
  const totalAmountRupees = addRupees(
    ...filtered.map((r) => (r.status === 'COMPLETED' ? r.amountRupees : 0)),
  );

  return {
    filtered,
    totals: {
      count: filtered.length,
      totalIssued,
      totalReceived,
      totalDifference,
      totalAmountRupees,
    },
  };
}

/**
 * Returns pending (unreceived) Die Cutting records, optionally segregated strictly by `metalType`.
 * Only these issued IDs may be selected when receiving, and receiving completes the same record in place.
 */
export function getPendingIssuedDieCuttingRecords(
  records: DieCuttingRecord[],
  metalType?: MetalType,
): DieCuttingRecord[] {
  return records
    .filter((r) => {
      if (r.status !== 'PENDING') return false;
      if (metalType && r.metalType !== metalType) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.recordDate.localeCompare(a.recordDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
}

/**
 * Completes a pending Die Cutting issue record in place — preserving its original
 * `transactionId` and issued fields, and automatically stamping `receivedDate` & `receivedAt`.
 */
export function completeDieCuttingIssue(
  issue: DieCuttingRecord,
  receipt: {
    metalReceived: number;
    amountRupees: number;
    receiveNotes?: string;
    receivedAt?: Date;
  },
): DieCuttingRecord {
  const now = receipt.receivedAt ?? new Date();
  const trimmedNotes = receipt.receiveNotes?.trim();
  return {
    ...issue,
    transactionId: issue.transactionId,
    status: 'COMPLETED',
    transactionType: 'CREDIT',
    weight: receipt.metalReceived,
    metalReceived: receipt.metalReceived,
    weightDifference: subtractWeights(issue.metalIssued, receipt.metalReceived),
    amountRupees: receipt.amountRupees,
    receiveNotes: trimmedNotes || undefined,
    receivedDate: getTodayIsoDate(now),
    receivedAt: now.toISOString(),
  };
}

export interface MachiningDustCaratSummary {
  carat: string;
  metalType: MetalType;
  totalDust: number; // grams, 3 decimal precision (received back)
  receiptCount: number; // number of completed receipts returning dust in this carat
}

export interface DashboardMetrics {
  metalType: MetalType;
  period: SummaryPeriod;
  dateRange: DateRange;
  wipKarigarJobs: KarigarWipItem[];
  finishedKarigarJobs: KarigarWipItem[];
  recentDieCutting: DieCuttingRecord[];
  dieCuttingTotalsInPeriod: DieCuttingTotals;
  metalIssued: number; // Goldsmith (Karigar) Debits in period
  metalIssuedToKarigars: number; // Explicit alias for Goldsmith (Karigar) Debits — segregated from Others
  dieCuttingIssued: number; // Metal issued to Die Cutting shops in period
  machiningIssued: number; // Metal issued to Machining & Enamel shops in period
  metalIssuedToOthers: number; // dieCuttingIssued + machiningIssued — segregated from Karigars
  metalReceived: number; // Goldsmith Credits in period (net metal returned)
  karigarWastage: number; // Allowed wastage (karigar salary) maintained separately on Credit entries
  machiningEnamelWeight: number; // Enamel weight recorded on Machining & Enamel receipts in period
  machiningTotalReceived: number; // Total weight received from Machining & Enamel in period
  machiningPendingBalance: number; // Pending metal balance with Machining & Enamel shops in period
  machiningWastage: number; // Machining wastage (shop charge) in period — kept separate from dust
  machiningDust: number; // Physical metal dust returned back in period — kept separate from wastage
  machiningDustByCarat: MachiningDustCaratSummary[]; // Carat-wise breakdown of dust returned back
  totalWastage: number; // Machining wastage charge only (never combined with dust returned)
  netWeightBalance: number; // metalIssued - metalReceived - karigarWastage
}

export function computeDashboardMetrics(params: {
  metalType: MetalType;
  period: SummaryPeriod;
  referenceDate: string;
  goldsmiths: Goldsmith[];
  transactions: GoldsmithTransaction[];
  dieCuttingRecords: DieCuttingRecord[];
  machiningRecords: MachiningRecord[];
}): DashboardMetrics {
  const {
    metalType,
    period,
    referenceDate,
    goldsmiths,
    transactions,
    dieCuttingRecords,
    machiningRecords,
  } = params;
  const dateRange = getPeriodDateRange(period, referenceDate);

  const gsNameMap = new Map(goldsmiths.map((g) => [g.id, g.name]));

  // Karigar Debit entries issued with an ornamentName -> tracked on Dashboard as WIP / Finished
  const debitOrnamentJobs: KarigarWipItem[] = transactions
    .filter(
      (t) =>
        t.metalType === metalType &&
        t.transactionType === 'DEBIT' &&
        Boolean(t.ornamentName && t.ornamentName.trim().length > 0),
    )
    .sort((a, b) => {
      const dateCmp = b.transactionDate.localeCompare(a.transactionDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    })
    .map((tx) => ({
      transaction: tx,
      goldsmithName: gsNameMap.get(tx.goldsmithId) || 'Unknown Karigar',
    }));

  const wipKarigarJobs = debitOrnamentJobs.filter((j) => j.transaction.workStatus !== 'FINISHED');
  const finishedKarigarJobs = debitOrnamentJobs.filter(
    (j) => j.transaction.workStatus === 'FINISHED',
  );

  const inRange = (isoDate: string) =>
    isoDate >= dateRange.startDate && isoDate <= dateRange.endDate;

  const periodTx = transactions.filter(
    (t) => t.metalType === metalType && inRange(t.transactionDate),
  );
  const metalIssued = addWeights(
    ...periodTx.filter((t) => t.transactionType === 'DEBIT').map((t) => t.weight),
  );
  const metalIssuedToKarigars = metalIssued;
  const metalReceived = addWeights(
    ...periodTx.filter((t) => t.transactionType === 'CREDIT').map((t) => t.weight),
  );
  const karigarWastage = addWeights(
    ...periodTx.filter((t) => t.transactionType === 'CREDIT').map((t) => getCreditWastage(t)),
  );

  const { filtered: allMetalDieCutting } = computeDieCuttingTotals(dieCuttingRecords, metalType);
  const { totals: dieCuttingTotalsInPeriod } = computeDieCuttingTotals(
    dieCuttingRecords,
    metalType,
    dateRange.startDate,
    dateRange.endDate,
  );

  const { totals: machiningPeriodTotals } = computeMachiningTotals(
    machiningRecords,
    metalType,
    dateRange.startDate,
    dateRange.endDate,
  );

  const dieCuttingIssued = dieCuttingTotalsInPeriod.totalIssued;
  const machiningIssued = machiningPeriodTotals.totalIssued;
  const metalIssuedToOthers = addWeights(dieCuttingIssued, machiningIssued);
  const machiningEnamelWeight = machiningPeriodTotals.totalEnamelWeight;
  const machiningTotalReceived = machiningPeriodTotals.totalWeightReceived;
  const machiningPendingBalance = machiningPeriodTotals.pendingMetalBalance;
  const machiningWastage = machiningPeriodTotals.totalWastage;
  const machiningDust = machiningPeriodTotals.totalDust;
  const machiningDustByCarat = machiningPeriodTotals.dustByCarat;
  const totalWastage = machiningWastage;

  const netWeightBalance = subtractWeights(metalIssued, addWeights(metalReceived, karigarWastage));

  return {
    metalType,
    period,
    dateRange,
    wipKarigarJobs,
    finishedKarigarJobs,
    recentDieCutting: allMetalDieCutting,
    dieCuttingTotalsInPeriod,
    metalIssued,
    metalIssuedToKarigars,
    dieCuttingIssued,
    machiningIssued,
    metalIssuedToOthers,
    metalReceived,
    karigarWastage,
    machiningEnamelWeight,
    machiningTotalReceived,
    machiningPendingBalance,
    machiningWastage,
    machiningDust,
    machiningDustByCarat,
    totalWastage,
    netWeightBalance,
  };
}

export interface MachiningTotals {
  count: number;
  totalIssued: number; // Sum of weightIssued across records
  totalEnamelWeight: number; // Sum of enamelWeight on COMPLETED entries
  totalWeightReceived: number; // Sum of totalWeightReceived on COMPLETED entries (includes enamel)
  totalNetMetalReceived: number; // Sum of (totalWeightReceived - enamelWeight) on COMPLETED entries
  totalWastage: number; // Sum of wastageWeight (machining charge) on COMPLETED entries — separate from dust
  totalDust: number; // Sum of dustWeight (metal returned back) on COMPLETED entries — separate from wastage
  dustByCarat: MachiningDustCaratSummary[]; // Carat-wise breakdown of physical dust returned back
  totalAccounted: number; // totalNetMetalReceived + totalWastage + totalDust
  pendingMetalBalance: number; // totalIssued - totalAccounted (0.000 = balanced, > 0 = metal pending with shop)
}

/**
 * Aggregates physical metal dust returned back from machining strictly by metalType and Carat/Purity.
 * Wastage (shop charge) is never included here.
 */
export function computeMachiningDustByCarat(
  records: MachiningRecord[],
  metalType: MetalType,
  startDate?: string,
  endDate?: string,
  shopName?: string,
): MachiningDustCaratSummary[] {
  const normalizedShop = shopName?.trim().toLowerCase() || '';
  const buckets = new Map<string, { dustMg: number; receiptCount: number }>();

  for (const r of records) {
    if (r.metalType !== metalType) continue;
    if (r.status !== 'COMPLETED') continue;
    if (startDate && r.recordDate < startDate) continue;
    if (endDate && r.recordDate > endDate) continue;
    if (normalizedShop && r.shopName.trim().toLowerCase() !== normalizedShop) continue;

    const dustMg = toMilligrams(r.dustWeight);
    if (dustMg <= 0) continue;

    const caratKey = r.carat.trim() || 'Unspecified';
    const existing = buckets.get(caratKey);
    if (existing) {
      existing.dustMg += dustMg;
      existing.receiptCount += 1;
    } else {
      buckets.set(caratKey, { dustMg, receiptCount: 1 });
    }
  }

  return Array.from(buckets.entries())
    .map(([carat, data]) => ({
      carat,
      metalType,
      totalDust: fromMilligrams(data.dustMg),
      receiptCount: data.receiptCount,
    }))
    .sort((a, b) => {
      const diff = toMilligrams(b.totalDust) - toMilligrams(a.totalDust);
      if (diff !== 0) return diff;
      return a.carat.localeCompare(b.carat);
    });
}

export function computeMachiningTotals(
  records: MachiningRecord[],
  metalType: MetalType,
  startDate?: string,
  endDate?: string,
  shopName?: string,
): { filtered: MachiningRecord[]; totals: MachiningTotals } {
  const normalizedShop = shopName?.trim().toLowerCase() || '';
  const filtered = records
    .filter((r) => {
      if (r.metalType !== metalType) return false;
      if (startDate && r.recordDate < startDate) return false;
      if (endDate && r.recordDate > endDate) return false;
      if (normalizedShop && r.shopName.trim().toLowerCase() !== normalizedShop) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.recordDate.localeCompare(a.recordDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const completed = filtered.filter((r) => r.status === 'COMPLETED');

  const totalIssued = addWeights(...filtered.map((r) => r.weightIssued));
  const totalEnamelWeight = addWeights(...completed.map((r) => r.enamelWeight));
  const totalWeightReceived = addWeights(...completed.map((r) => r.totalWeightReceived));
  const totalWastage = addWeights(...completed.map((r) => r.wastageWeight));
  const totalDust = addWeights(...completed.map((r) => r.dustWeight));
  const dustByCarat = computeMachiningDustByCarat(filtered, metalType);

  const receiptSummary = calculateMachiningReceiptSummary(
    totalEnamelWeight,
    totalWeightReceived,
    totalWastage,
    totalDust,
  );
  const pendingMetalBalance = subtractWeights(totalIssued, receiptSummary.metalAccounted);

  return {
    filtered,
    totals: {
      count: filtered.length,
      totalIssued,
      totalEnamelWeight,
      totalWeightReceived,
      totalNetMetalReceived: receiptSummary.netMetalReceived,
      totalWastage,
      totalDust,
      dustByCarat,
      totalAccounted: receiptSummary.metalAccounted,
      pendingMetalBalance,
    },
  };
}

/**
 * Returns pending (unreceived) Machining & Enamel records, optionally segregated strictly by `metalType`.
 * Only these issued IDs may be selected when receiving, and receiving completes the same record in place.
 */
export function getPendingIssuedMachiningRecords(
  records: MachiningRecord[],
  metalType?: MetalType,
): MachiningRecord[] {
  return records
    .filter((r) => {
      if (r.status !== 'PENDING') return false;
      if (metalType && r.metalType !== metalType) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.recordDate.localeCompare(a.recordDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
}

/**
 * Completes a pending Machining & Enamel issue record in place — preserving its original
 * `transactionId` and issued fields, and automatically stamping `receivedDate` & `receivedAt`.
 */
export function completeMachiningIssue(
  issue: MachiningRecord,
  receipt: {
    enamelWeight: number;
    totalWeightReceived: number;
    wastageWeight: number;
    dustWeight: number;
    receiveNotes?: string;
    receivedAt?: Date;
  },
): MachiningRecord {
  const now = receipt.receivedAt ?? new Date();
  const trimmedNotes = receipt.receiveNotes?.trim();
  return {
    ...issue,
    transactionId: issue.transactionId,
    status: 'COMPLETED',
    transactionType: 'CREDIT',
    enamelWeight: receipt.enamelWeight,
    totalWeightReceived: receipt.totalWeightReceived,
    wastageWeight: receipt.wastageWeight,
    dustWeight: receipt.dustWeight,
    receiveNotes: trimmedNotes || undefined,
    receivedDate: getTodayIsoDate(now),
    receivedAt: now.toISOString(),
  };
}
