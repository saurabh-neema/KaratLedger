import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoldsmithLedger,
  buildGoldsmithStatement,
  completeDieCuttingIssue,
  completeMachiningIssue,
  computeDashboardMetrics,
  computeDieCuttingTotals,
  computeGoldsmithCaratBreakdown,
  computeGoldsmithMetalSummary,
  computeMachiningDustByCarat,
  computeMachiningTotals,
  getPendingIssuedDieCuttingRecords,
  getPendingIssuedMachiningRecords,
} from './ledger';
import { normalizeState } from '../db/store';
import { createBlankInitialState } from '../db/seed';
import type {
  DieCuttingRecord,
  Goldsmith,
  GoldsmithTransaction,
  MachiningRecord,
} from '../types/models';

const sampleGoldsmiths: Goldsmith[] = [
  {
    id: 'gs-1',
    name: 'Ramesh Soni',
    mobileNumber: '9820111222',
    address: 'Zaveri Bazar',
    photoDataUrl: null,
    createdAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-01T08:00:00Z',
  },
];

const sampleTransactions: GoldsmithTransaction[] = [
  {
    transactionId: 'GS-20261101-100000',
    goldsmithId: 'gs-1',
    transactionType: 'DEBIT',
    metalType: 'GOLD',
    itemName: 'Bangle',
    ornamentName: 'Antique Kundan Bangles Pair',
    workStatus: 'WIP',
    weight: 40.0,
    wastageWeight: 0,
    carat: '22K Gold',
    notes: 'Issued bullion',
    transactionDate: '2026-11-01',
    createdAt: '2026-11-01T10:00:00Z',
  },
  {
    transactionId: 'GS-20261105-110000',
    goldsmithId: 'gs-1',
    transactionType: 'DEBIT',
    metalType: 'SILVER',
    itemName: 'Anklet',
    ornamentName: 'Bridal Payal Set',
    workStatus: 'WIP',
    weight: 250.0,
    wastageWeight: 0,
    carat: '92.5 Silver',
    notes: 'Silver lot',
    transactionDate: '2026-11-05',
    createdAt: '2026-11-05T11:00:00Z',
  },
  {
    transactionId: 'GS-20261110-120000',
    goldsmithId: 'gs-1',
    transactionType: 'CREDIT',
    metalType: 'GOLD',
    itemName: 'Bangle',
    weight: 15.25,
    wastageWeight: 0.75,
    carat: '22K Gold',
    notes: 'Partial delivery with allowed wastage',
    transactionDate: '2026-11-10',
    createdAt: '2026-11-10T12:00:00Z',
  },
  {
    transactionId: 'GS-20261120-150000',
    goldsmithId: 'gs-1',
    transactionType: 'DEBIT',
    metalType: 'GOLD',
    itemName: 'Ring',
    ornamentName: 'Signet Filigree Ring',
    workStatus: 'FINISHED',
    weight: 12.5,
    wastageWeight: 0,
    carat: '22K Gold',
    notes: 'Additional gold',
    transactionDate: '2026-11-20',
    createdAt: '2026-11-20T15:00:00Z',
  },
  {
    transactionId: 'GS-20261122-160000',
    goldsmithId: 'gs-1',
    transactionType: 'CREDIT',
    metalType: 'SILVER',
    itemName: 'Anklet',
    weight: 100.5,
    wastageWeight: 2.25,
    carat: '92.5 Silver',
    notes: 'Silver return with making wastage',
    transactionDate: '2026-11-22',
    createdAt: '2026-11-22T16:00:00Z',
  },
];

test('goldsmith summary and running ledger strictly segregate Gold and Silver and maintain wastage separately', () => {
  const goldSummary = computeGoldsmithMetalSummary(sampleTransactions, 'gs-1', 'GOLD');
  const silverSummary = computeGoldsmithMetalSummary(sampleTransactions, 'gs-1', 'SILVER');

  assert.equal(goldSummary.totalDebit, 52.5);
  assert.equal(goldSummary.totalCredit, 15.25);
  assert.equal(goldSummary.totalWastage, 0.75);
  assert.equal(goldSummary.netBalance, 36.5); // 52.500 - 15.250 - 0.750
  assert.equal(goldSummary.transactionCount, 3);

  assert.equal(silverSummary.totalDebit, 250.0);
  assert.equal(silverSummary.totalCredit, 100.5);
  assert.equal(silverSummary.totalWastage, 2.25);
  assert.equal(silverSummary.netBalance, 147.25); // 250.000 - 100.500 - 2.250
  assert.equal(silverSummary.transactionCount, 2);

  const goldLedger = buildGoldsmithLedger(sampleTransactions, 'gs-1', 'GOLD');
  assert.deepEqual(
    goldLedger.map((e) => e.runningBalance),
    [40.0, 24.0, 36.5],
  );
  assert.deepEqual(
    goldLedger.map((e) => e.wastage),
    [0, 0.75, 0],
  );
});

test('goldsmith date-range statement computes exact Opening, Period, Wastage, and Closing balances per metal', () => {
  const stmt = buildGoldsmithStatement(
    sampleTransactions,
    'gs-1',
    'GOLD',
    '2026-11-10',
    '2026-11-25',
  );

  // Only Nov 1 (40.000 Debit) occurred before Nov 10
  assert.equal(stmt.openingBalance, 40.0);
  assert.equal(stmt.entries.length, 2);
  assert.equal(stmt.periodDebit, 12.5);
  assert.equal(stmt.periodCredit, 15.25);
  assert.equal(stmt.periodWastage, 0.75);
  assert.equal(stmt.closingBalance, 36.5);

  // Date range starting AFTER Nov 10 must include Nov 10 credit + wastage in Opening Balance
  const laterStmt = buildGoldsmithStatement(
    sampleTransactions,
    'gs-1',
    'GOLD',
    '2026-11-15',
    '2026-11-25',
  );
  assert.equal(laterStmt.openingBalance, 24.0);
  assert.equal(laterStmt.periodWastage, 0);
  assert.equal(laterStmt.closingBalance, 36.5);
});

test('dashboard metrics isolate Karigar WIP ornaments, Die Cutting Debit/Credit charges, metal flows, wastage, and enamel strictly by metal', () => {
  const dieCutting: DieCuttingRecord[] = [
    {
      transactionId: 'DIE-20261125-110500',
      status: 'COMPLETED',
      dieCutterId: 'dc-shreeji',
      vendorName: 'Shreeji Die Works',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Pendant',
      weight: 17.925,
      metalIssued: 18.5,
      metalReceived: 17.925,
      weightDifference: 0.575,
      amountRupees: 1850.5,
      notes: 'Gold issued for lotus die stamp',
      receiveNotes: 'Lotus die stamp received & paid',
      recordDate: '2026-11-25',
      createdAt: '2026-11-25T11:05:00Z',
      receivedDate: '2026-11-25',
      receivedAt: '2026-11-25T16:30:00Z',
    },
    {
      transactionId: 'DIE-20261126-100000',
      status: 'COMPLETED',
      dieCutterId: 'dc-silvercraft',
      vendorName: 'SilverCraft Press',
      transactionType: 'CREDIT',
      metalType: 'SILVER',
      itemName: 'Bangle',
      weight: 83.25,
      metalIssued: 85.0,
      metalReceived: 83.25,
      weightDifference: 1.75,
      amountRupees: 950.0,
      notes: 'Silver issued for embossed cuff',
      receiveNotes: 'Embossed silver cuff received & paid',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T10:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T14:40:00Z',
    },
  ];

  const machining: MachiningRecord[] = [
    {
      transactionId: 'MCH-20261126-100000',
      status: 'COMPLETED',
      shopId: 'ms-mahalaxmi',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Chain',
      carat: '22K (916)',
      weightIssued: 50.0,
      enamelWeight: 1.45,
      totalWeightReceived: 49.65, // Net metal = 48.200 g; + 1.100 wastage + 0.700 dust = 50.000 g exact
      wastageWeight: 1.1,
      dustWeight: 0.7,
      notes: 'Issued for CNC & enamel',
      receiveNotes: 'Received enameled chain + dust',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T10:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T15:00:00Z',
    },
    {
      transactionId: 'MCH-20261126-160000',
      status: 'COMPLETED',
      shopId: 'ms-kalamandir',
      shopName: 'Kala Mandir Laser & Enamel',
      transactionType: 'CREDIT',
      metalType: 'SILVER',
      itemName: 'Pendant',
      carat: '92.5 Sterling Silver',
      weightIssued: 30.0,
      enamelWeight: 2.0,
      totalWeightReceived: 31.2, // Net metal = 29.200 g; + 0.500 wastage + 0.300 dust = 30.000 g exact
      wastageWeight: 0.5,
      dustWeight: 0.3,
      notes: 'Silver pendant issued',
      receiveNotes: 'Silver pendant received',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T16:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T18:00:00Z',
    },
  ];

  // Add a DEBIT without ornamentName to confirm it is excluded from WIP ornament list
  const transactionsWithBlankOrnament: GoldsmithTransaction[] = [
    ...sampleTransactions,
    {
      transactionId: 'GS-20261123-090000',
      goldsmithId: 'gs-1',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Chain',
      weight: 5.0,
      wastageWeight: 0,
      carat: '22K Gold',
      notes: 'General bullion advance without ornament',
      transactionDate: '2026-11-23',
      createdAt: '2026-11-23T09:00:00Z',
    },
  ];

  const goldDash = computeDashboardMetrics({
    metalType: 'GOLD',
    period: 'MONTHLY',
    referenceDate: '2026-11-27',
    goldsmiths: sampleGoldsmiths,
    transactions: transactionsWithBlankOrnament,
    dieCuttingRecords: dieCutting,
    machiningRecords: machining,
  });

  assert.equal(goldDash.wipKarigarJobs.length, 1);
  assert.equal(goldDash.wipKarigarJobs[0].transaction.ornamentName, 'Antique Kundan Bangles Pair');
  assert.equal(goldDash.wipKarigarJobs[0].goldsmithName, 'Ramesh Soni');
  assert.equal(goldDash.finishedKarigarJobs.length, 1);
  assert.equal(goldDash.finishedKarigarJobs[0].transaction.ornamentName, 'Signet Filigree Ring');
  assert.equal(goldDash.metalIssued, 57.5);
  assert.equal(goldDash.metalIssuedToKarigars, 57.5);
  assert.equal(goldDash.dieCuttingIssued, 18.5);
  assert.equal(goldDash.machiningIssued, 50.0);
  assert.equal(goldDash.metalIssuedToOthers, 68.5); // 18.500 Die Cutting + 50.000 Machining (never combined with Karigars)
  assert.equal(goldDash.metalReceived, 15.25);
  assert.equal(goldDash.karigarWastage, 0.75);
  assert.equal(goldDash.netWeightBalance, 41.5);
  assert.equal(goldDash.machiningEnamelWeight, 1.45);
  assert.equal(goldDash.machiningWastage, 1.1);
  assert.equal(goldDash.machiningDust, 0.7);
  assert.equal(goldDash.totalWastage, 1.1); // Strictly wastage charge (never combined with dust)
  assert.deepEqual(goldDash.machiningDustByCarat, [
    { carat: '22K (916)', metalType: 'GOLD', totalDust: 0.7, receiptCount: 1 },
  ]);
  assert.equal(goldDash.dieCuttingTotalsInPeriod.totalIssued, 18.5);
  assert.equal(goldDash.dieCuttingTotalsInPeriod.totalReceived, 17.925);
  assert.equal(goldDash.dieCuttingTotalsInPeriod.totalDifference, 0.575);
  assert.equal(goldDash.dieCuttingTotalsInPeriod.totalAmountRupees, 1850.5);

  const silverDash = computeDashboardMetrics({
    metalType: 'SILVER',
    period: 'MONTHLY',
    referenceDate: '2026-11-27',
    goldsmiths: sampleGoldsmiths,
    transactions: transactionsWithBlankOrnament,
    dieCuttingRecords: dieCutting,
    machiningRecords: machining,
  });

  assert.equal(silverDash.wipKarigarJobs.length, 1);
  assert.equal(silverDash.wipKarigarJobs[0].transaction.ornamentName, 'Bridal Payal Set');
  assert.equal(silverDash.finishedKarigarJobs.length, 0);
  assert.equal(silverDash.metalIssued, 250.0);
  assert.equal(silverDash.metalIssuedToKarigars, 250.0);
  assert.equal(silverDash.dieCuttingIssued, 85.0);
  assert.equal(silverDash.machiningIssued, 30.0);
  assert.equal(silverDash.metalIssuedToOthers, 115.0); // 85.000 Die Cutting + 30.000 Machining (never combined with Karigars)
  assert.equal(silverDash.metalReceived, 100.5);
  assert.equal(silverDash.karigarWastage, 2.25);
  assert.equal(silverDash.netWeightBalance, 147.25);
  assert.equal(silverDash.machiningEnamelWeight, 2.0);
  assert.equal(silverDash.machiningWastage, 0.5);
  assert.equal(silverDash.machiningDust, 0.3);
  assert.equal(silverDash.totalWastage, 0.5); // Strictly wastage charge (never combined with dust)
  assert.deepEqual(silverDash.machiningDustByCarat, [
    { carat: '92.5 Sterling Silver', metalType: 'SILVER', totalDust: 0.3, receiptCount: 1 },
  ]);
  assert.equal(silverDash.dieCuttingTotalsInPeriod.totalIssued, 85.0);
  assert.equal(silverDash.dieCuttingTotalsInPeriod.totalReceived, 83.25);
  assert.equal(silverDash.dieCuttingTotalsInPeriod.totalDifference, 1.75);
  assert.equal(silverDash.dieCuttingTotalsInPeriod.totalAmountRupees, 950.0);

  const goldDieTotals = computeDieCuttingTotals(dieCutting, 'GOLD', undefined, undefined, 'Shreeji Die Works');
  assert.equal(goldDieTotals.totals.count, 1);
  assert.equal(goldDieTotals.totals.totalIssued, 18.5);
  assert.equal(goldDieTotals.totals.totalReceived, 17.925);
  assert.equal(goldDieTotals.totals.totalDifference, 0.575);
  assert.equal(goldDieTotals.totals.totalAmountRupees, 1850.5);

  const emptyVendorFilter = computeDieCuttingTotals(dieCutting, 'GOLD', undefined, undefined, 'SilverCraft Press');
  assert.equal(emptyVendorFilter.totals.count, 0);
  assert.equal(emptyVendorFilter.totals.totalAmountRupees, 0);

  const goldMachiningTotals = computeMachiningTotals(
    machining,
    'GOLD',
    undefined,
    undefined,
    'Shree Mahalaxmi CNC & Meena',
  );
  assert.equal(goldMachiningTotals.totals.count, 1);
  assert.equal(goldMachiningTotals.totals.totalIssued, 50.0);
  assert.equal(goldMachiningTotals.totals.totalEnamelWeight, 1.45);
  assert.equal(goldMachiningTotals.totals.totalWeightReceived, 49.65);
  assert.equal(goldMachiningTotals.totals.totalNetMetalReceived, 48.2);
  assert.equal(goldMachiningTotals.totals.totalWastage, 1.1);
  assert.equal(goldMachiningTotals.totals.totalDust, 0.7);
  assert.deepEqual(goldMachiningTotals.totals.dustByCarat, [
    { carat: '22K (916)', metalType: 'GOLD', totalDust: 0.7, receiptCount: 1 },
  ]);
  assert.equal(goldMachiningTotals.totals.totalAccounted, 50.0);
  assert.equal(goldMachiningTotals.totals.pendingMetalBalance, 0);

  // Shop filter on GOLD must exclude SILVER shop records
  const crossShopGold = computeMachiningTotals(
    machining,
    'GOLD',
    undefined,
    undefined,
    'Kala Mandir Laser & Enamel',
  );
  assert.equal(crossShopGold.totals.count, 0);
  assert.equal(crossShopGold.totals.totalIssued, 0);
});

test('completing pending Die Cutting & Machining issues keeps exact same transactionId, auto-stamps receive date/time, and removes from pending list', () => {
  const dieRecords: DieCuttingRecord[] = [
    {
      transactionId: 'DIE-20261125-100000',
      status: 'COMPLETED',
      dieCutterId: 'dc-1',
      vendorName: 'Shreeji Die Works',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Pendant',
      weight: 19.5,
      metalIssued: 20.0,
      metalReceived: 19.5,
      weightDifference: 0.5,
      amountRupees: 1100,
      notes: 'Issued bullion',
      recordDate: '2026-11-25',
      createdAt: '2026-11-25T10:00:00Z',
      receivedDate: '2026-11-25',
      receivedAt: '2026-11-25T15:00:00Z',
    },
    {
      transactionId: 'DIE-20261127-090000',
      status: 'PENDING',
      dieCutterId: 'dc-2',
      vendorName: 'Rajkot Laser Die Craft',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Ring',
      weight: 15.25,
      metalIssued: 15.25,
      metalReceived: 0,
      weightDifference: 15.25,
      amountRupees: 0,
      notes: 'Pending ring stamp',
      recordDate: '2026-11-27',
      createdAt: '2026-11-27T09:00:00Z',
    },
    {
      transactionId: 'DIE-20261127-100000',
      status: 'PENDING',
      dieCutterId: 'dc-2',
      vendorName: 'Rajkot Laser Die Craft',
      transactionType: 'DEBIT',
      metalType: 'SILVER',
      itemName: 'Kada',
      weight: 60.0,
      metalIssued: 60.0,
      metalReceived: 0,
      weightDifference: 60.0,
      amountRupees: 0,
      notes: '',
      recordDate: '2026-11-27',
      createdAt: '2026-11-27T10:00:00Z',
    },
  ];

  const pendingGoldDie = getPendingIssuedDieCuttingRecords(dieRecords, 'GOLD');
  assert.deepEqual(
    pendingGoldDie.map((r) => r.transactionId),
    ['DIE-20261127-090000'],
  );

  const pendingSilverDie = getPendingIssuedDieCuttingRecords(dieRecords, 'SILVER');
  assert.deepEqual(
    pendingSilverDie.map((r) => r.transactionId),
    ['DIE-20261127-100000'],
  );

  // Complete the pending Gold Die Cutting issue in place
  const receivedMoment = new Date(2026, 10, 27, 16, 42, 15);
  const completedDie = completeDieCuttingIssue(pendingGoldDie[0], {
    metalReceived: 14.875,
    amountRupees: 1325.5,
    receiveNotes: 'Stamped blanks returned',
    receivedAt: receivedMoment,
  });

  // Same exact transactionId, preserved issued weight, auto-stamped receivedDate/receivedAt
  assert.equal(completedDie.transactionId, 'DIE-20261127-090000');
  assert.equal(completedDie.status, 'COMPLETED');
  assert.equal(completedDie.metalIssued, 15.25);
  assert.equal(completedDie.metalReceived, 14.875);
  assert.equal(completedDie.weightDifference, 0.375);
  assert.equal(completedDie.amountRupees, 1325.5);
  assert.equal(completedDie.receivedDate, '2026-11-27');
  assert.equal(completedDie.receivedAt, receivedMoment.toISOString());

  const updatedDieList = dieRecords.map((r) =>
    r.transactionId === completedDie.transactionId ? completedDie : r,
  );
  assert.equal(updatedDieList.length, dieRecords.length); // No duplicate row added
  assert.equal(getPendingIssuedDieCuttingRecords(updatedDieList, 'GOLD').length, 0);
  assert.equal(getPendingIssuedDieCuttingRecords(updatedDieList, 'SILVER').length, 1);

  const machRecords: MachiningRecord[] = [
    {
      transactionId: 'MCH-20261126-100000',
      status: 'COMPLETED',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Bangle',
      carat: '22K (916)',
      weightIssued: 30.0,
      enamelWeight: 1.0,
      totalWeightReceived: 29.8,
      wastageWeight: 0.7,
      dustWeight: 0.5,
      notes: '',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T10:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T16:00:00Z',
    },
    {
      transactionId: 'MCH-20261127-083000',
      status: 'PENDING',
      shopId: 'ms-2',
      shopName: 'Kala Mandir Laser & Enamel',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Pendant',
      carat: '22K (916)',
      weightIssued: 14.5,
      enamelWeight: 0,
      totalWeightReceived: 0,
      wastageWeight: 0,
      dustWeight: 0,
      notes: '',
      recordDate: '2026-11-27',
      createdAt: '2026-11-27T08:30:00Z',
    },
    {
      transactionId: 'MCH-20261127-093000',
      status: 'PENDING',
      shopId: 'ms-2',
      shopName: 'Kala Mandir Laser & Enamel',
      transactionType: 'DEBIT',
      metalType: 'SILVER',
      itemName: 'Kada',
      carat: '92.5 Sterling Silver',
      weightIssued: 54.0,
      enamelWeight: 0,
      totalWeightReceived: 0,
      wastageWeight: 0,
      dustWeight: 0,
      notes: '',
      recordDate: '2026-11-27',
      createdAt: '2026-11-27T09:30:00Z',
    },
  ];

  const pendingGoldMach = getPendingIssuedMachiningRecords(machRecords, 'GOLD');
  assert.deepEqual(
    pendingGoldMach.map((r) => r.transactionId),
    ['MCH-20261127-083000'],
  );

  const completedMach = completeMachiningIssue(pendingGoldMach[0], {
    enamelWeight: 0.5,
    totalWeightReceived: 14.4,
    wastageWeight: 0.4,
    dustWeight: 0.2,
    receiveNotes: 'Meena finished',
    receivedAt: receivedMoment,
  });

  assert.equal(completedMach.transactionId, 'MCH-20261127-083000');
  assert.equal(completedMach.status, 'COMPLETED');
  assert.equal(completedMach.weightIssued, 14.5);
  assert.equal(completedMach.enamelWeight, 0.5);
  assert.equal(completedMach.totalWeightReceived, 14.4);
  assert.equal(completedMach.receivedDate, '2026-11-27');
  assert.equal(completedMach.receivedAt, receivedMoment.toISOString());

  const updatedMachList = machRecords.map((r) =>
    r.transactionId === completedMach.transactionId ? completedMach : r,
  );
  assert.equal(updatedMachList.length, machRecords.length); // No duplicate row added
  assert.equal(getPendingIssuedMachiningRecords(updatedMachList, 'GOLD').length, 0);
  assert.equal(getPendingIssuedMachiningRecords(updatedMachList, 'SILVER').length, 1);
});

test('normalizeState merges legacy paired DEBIT + CREDIT records into single-ID COMPLETED records', () => {
  const blank = createBlankInitialState();
  const legacyState = {
    ...blank,
    schemaVersion: 5,
    dieCuttingRecords: [
      {
        transactionId: 'DIE-20261124-110500',
        vendorName: 'Shreeji Die Works',
        transactionType: 'DEBIT' as const,
        metalType: 'GOLD' as const,
        itemName: 'Pendant',
        weight: 22.4,
        metalIssued: 22.4,
        metalReceived: 0,
        weightDifference: 22.4,
        amountRupees: 0,
        notes: 'Issued strip',
        recordDate: '2026-11-24',
        createdAt: '2026-11-24T11:05:00Z',
      },
      {
        transactionId: 'DIE-20261124-164500',
        issuedTransactionId: 'DIE-20261124-110500',
        vendorName: 'Shreeji Die Works',
        transactionType: 'CREDIT' as const,
        metalType: 'GOLD' as const,
        itemName: 'Pendant',
        weight: 21.85,
        metalIssued: 0,
        metalReceived: 21.85,
        weightDifference: -21.85,
        amountRupees: 1450,
        notes: 'Received blanks',
        recordDate: '2026-11-24',
        createdAt: '2026-11-24T16:45:00Z',
      },
    ] as unknown as DieCuttingRecord[],
    machiningRecords: [
      {
        transactionId: 'MCH-20261126-101500',
        shopName: 'Shree Mahalaxmi CNC & Meena',
        transactionType: 'DEBIT' as const,
        metalType: 'GOLD' as const,
        itemName: 'Bangle',
        carat: '22K (916)',
        weightIssued: 36.2,
        enamelWeight: 0,
        totalWeightReceived: 0,
        wastageWeight: 0,
        dustWeight: 0,
        notes: 'Issued bangle',
        recordDate: '2026-11-26',
        createdAt: '2026-11-26T10:15:00Z',
      },
      {
        transactionId: 'MCH-20261126-172000',
        issuedTransactionId: 'MCH-20261126-101500',
        shopName: 'Shree Mahalaxmi CNC & Meena',
        transactionType: 'CREDIT' as const,
        metalType: 'GOLD' as const,
        itemName: 'Bangle',
        carat: '22K (916)',
        weightIssued: 0,
        enamelWeight: 1.35,
        totalWeightReceived: 35.6,
        wastageWeight: 1.15,
        dustWeight: 0.8,
        notes: 'Received enameled bangle',
        recordDate: '2026-11-26',
        createdAt: '2026-11-26T17:20:00Z',
      },
    ] as unknown as MachiningRecord[],
  };

  const normalized = normalizeState(legacyState);
  assert.equal(normalized.dieCuttingRecords.length, 1);
  assert.equal(normalized.dieCuttingRecords[0].transactionId, 'DIE-20261124-110500');
  assert.equal(normalized.dieCuttingRecords[0].status, 'COMPLETED');
  assert.equal(normalized.dieCuttingRecords[0].metalIssued, 22.4);
  assert.equal(normalized.dieCuttingRecords[0].metalReceived, 21.85);
  assert.equal(normalized.dieCuttingRecords[0].amountRupees, 1450);
  assert.equal(normalized.dieCuttingRecords[0].receivedAt, '2026-11-24T16:45:00Z');

  assert.equal(normalized.machiningRecords.length, 1);
  assert.equal(normalized.machiningRecords[0].transactionId, 'MCH-20261126-101500');
  assert.equal(normalized.machiningRecords[0].status, 'COMPLETED');
  assert.equal(normalized.machiningRecords[0].weightIssued, 36.2);
  assert.equal(normalized.machiningRecords[0].totalWeightReceived, 35.6);
  assert.equal(normalized.machiningRecords[0].enamelWeight, 1.35);
  assert.equal(normalized.machiningRecords[0].receivedAt, '2026-11-26T17:20:00Z');
});

test('computeMachiningDustByCarat segregates dust returned by metal and carat with exact milligram precision', () => {
  const records: MachiningRecord[] = [
    {
      transactionId: 'MCH-20261124-100000',
      status: 'COMPLETED',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Bangle',
      carat: '22K (916)',
      weightIssued: 36.2,
      enamelWeight: 1.35,
      totalWeightReceived: 35.6,
      wastageWeight: 1.15,
      dustWeight: 0.8,
      notes: '',
      recordDate: '2026-11-24',
      createdAt: '2026-11-24T10:00:00Z',
      receivedDate: '2026-11-24',
      receivedAt: '2026-11-24T16:00:00Z',
    },
    {
      transactionId: 'MCH-20261125-110000',
      status: 'COMPLETED',
      shopId: 'ms-2',
      shopName: 'Precision Gold Machining Works',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Earrings',
      carat: '18K (750)',
      weightIssued: 24.0,
      enamelWeight: 0.9,
      totalWeightReceived: 23.65,
      wastageWeight: 0.75,
      dustWeight: 0.5,
      notes: '',
      recordDate: '2026-11-25',
      createdAt: '2026-11-25T11:00:00Z',
      receivedDate: '2026-11-25',
      receivedAt: '2026-11-25T16:30:00Z',
    },
    {
      transactionId: 'MCH-20261126-120000',
      status: 'COMPLETED',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Ring',
      carat: '22K (916)',
      weightIssued: 12.0,
      enamelWeight: 0.25,
      totalWeightReceived: 11.425,
      wastageWeight: 0.5,
      dustWeight: 0.325,
      notes: '',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T12:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T17:00:00Z',
    },
    // Completed Gold record with 0 dust should be excluded from dust buckets
    {
      transactionId: 'MCH-20261126-140000',
      status: 'COMPLETED',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Pendant',
      carat: '14K (585)',
      weightIssued: 10.0,
      enamelWeight: 0.5,
      totalWeightReceived: 10.2,
      wastageWeight: 0.3,
      dustWeight: 0,
      notes: '',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T14:00:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T18:00:00Z',
    },
    // Pending Gold record should be excluded
    {
      transactionId: 'MCH-20261127-090000',
      status: 'PENDING',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Necklace',
      carat: '22K (916)',
      weightIssued: 25.0,
      enamelWeight: 0,
      totalWeightReceived: 0,
      wastageWeight: 0,
      dustWeight: 0,
      notes: '',
      recordDate: '2026-11-27',
      createdAt: '2026-11-27T09:00:00Z',
    },
    // Silver records must never leak into Gold dust buckets
    {
      transactionId: 'MCH-20261125-150000',
      status: 'COMPLETED',
      shopId: 'ms-3',
      shopName: 'Kala Mandir Laser & Enamel',
      transactionType: 'CREDIT',
      metalType: 'SILVER',
      itemName: 'Anklet',
      carat: '92.5 Sterling Silver',
      weightIssued: 75.0,
      enamelWeight: 2.1,
      totalWeightReceived: 73.1,
      wastageWeight: 2.4,
      dustWeight: 1.6,
      notes: '',
      recordDate: '2026-11-25',
      createdAt: '2026-11-25T15:00:00Z',
      receivedDate: '2026-11-25',
      receivedAt: '2026-11-25T19:00:00Z',
    },
    {
      transactionId: 'MCH-20261126-153000',
      status: 'COMPLETED',
      shopId: 'ms-1',
      shopName: 'Shree Mahalaxmi CNC & Meena',
      transactionType: 'CREDIT',
      metalType: 'SILVER',
      itemName: 'Chain',
      carat: '99.9 Fine Silver',
      weightIssued: 48.0,
      enamelWeight: 0,
      totalWeightReceived: 46.5,
      wastageWeight: 0.9,
      dustWeight: 0.6,
      notes: '',
      recordDate: '2026-11-26',
      createdAt: '2026-11-26T15:30:00Z',
      receivedDate: '2026-11-26',
      receivedAt: '2026-11-26T19:30:00Z',
    },
  ];

  const goldDust = computeMachiningDustByCarat(records, 'GOLD');
  assert.deepEqual(goldDust, [
    { carat: '22K (916)', metalType: 'GOLD', totalDust: 1.125, receiptCount: 2 },
    { carat: '18K (750)', metalType: 'GOLD', totalDust: 0.5, receiptCount: 1 },
  ]);

  const silverDust = computeMachiningDustByCarat(records, 'SILVER');
  assert.deepEqual(silverDust, [
    { carat: '92.5 Sterling Silver', metalType: 'SILVER', totalDust: 1.6, receiptCount: 1 },
    { carat: '99.9 Fine Silver', metalType: 'SILVER', totalDust: 0.6, receiptCount: 1 },
  ]);

  // Shop scoping keeps only that shop's carat dust
  const shopScopedGold = computeMachiningDustByCarat(
    records,
    'GOLD',
    undefined,
    undefined,
    'Precision Gold Machining Works',
  );
  assert.deepEqual(shopScopedGold, [
    { carat: '18K (750)', metalType: 'GOLD', totalDust: 0.5, receiptCount: 1 },
  ]);

  // Date-range scoping filters by receivedDate / recordDate
  const dateScopedGold = computeMachiningDustByCarat(
    records,
    'GOLD',
    '2026-11-25',
    '2026-11-26',
  );
  assert.deepEqual(dateScopedGold, [
    { carat: '18K (750)', metalType: 'GOLD', totalDust: 0.5, receiptCount: 1 },
    { carat: '22K (916)', metalType: 'GOLD', totalDust: 0.325, receiptCount: 1 },
  ]);
});

test('computeGoldsmithCaratBreakdown tracks issued, received, wastage, and pending strictly per metal and caratage', () => {
  const multiCaratTx: GoldsmithTransaction[] = [
    // 22K Gold: Issued 50.000, Received 20.500, Wastage 0.750 -> Pending 28.750
    {
      transactionId: 'GS-20261110-100000',
      goldsmithId: 'gs-1',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Bangle',
      weight: 30.0,
      wastageWeight: 0,
      carat: '22K (916)',
      notes: '',
      transactionDate: '2026-11-10',
      createdAt: '2026-11-10T10:00:00Z',
    },
    {
      transactionId: 'GS-20261112-100000',
      goldsmithId: 'gs-1',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Necklace',
      weight: 20.0,
      wastageWeight: 0,
      carat: '22K (916)',
      notes: '',
      transactionDate: '2026-11-12',
      createdAt: '2026-11-12T10:00:00Z',
    },
    {
      transactionId: 'GS-20261115-100000',
      goldsmithId: 'gs-1',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Bangle',
      weight: 20.5,
      wastageWeight: 0.75,
      carat: '22K (916)',
      notes: '',
      transactionDate: '2026-11-15',
      createdAt: '2026-11-15T10:00:00Z',
    },
    // 18K Gold: Issued 18.250, Received 10.125, Wastage 0.375 -> Pending 7.750
    {
      transactionId: 'GS-20261116-100000',
      goldsmithId: 'gs-1',
      transactionType: 'DEBIT',
      metalType: 'GOLD',
      itemName: 'Ring',
      weight: 18.25,
      wastageWeight: 0,
      carat: '18K (750)',
      notes: '',
      transactionDate: '2026-11-16',
      createdAt: '2026-11-16T10:00:00Z',
    },
    {
      transactionId: 'GS-20261118-100000',
      goldsmithId: 'gs-1',
      transactionType: 'CREDIT',
      metalType: 'GOLD',
      itemName: 'Ring',
      weight: 10.125,
      wastageWeight: 0.375,
      carat: '18K (750)',
      notes: '',
      transactionDate: '2026-11-18',
      createdAt: '2026-11-18T10:00:00Z',
    },
    // Silver purities must remain strictly segregated from Gold
    {
      transactionId: 'GS-20261119-100000',
      goldsmithId: 'gs-1',
      transactionType: 'DEBIT',
      metalType: 'SILVER',
      itemName: 'Kada',
      weight: 100.0,
      wastageWeight: 0,
      carat: '99.9 Fine Silver',
      notes: '',
      transactionDate: '2026-11-19',
      createdAt: '2026-11-19T10:00:00Z',
    },
    {
      transactionId: 'GS-20261120-100000',
      goldsmithId: 'gs-1',
      transactionType: 'CREDIT',
      metalType: 'SILVER',
      itemName: 'Kada',
      weight: 60.0,
      wastageWeight: 2.0,
      carat: '99.9 Fine Silver',
      notes: '',
      transactionDate: '2026-11-20',
      createdAt: '2026-11-20T10:00:00Z',
    },
  ];

  const goldCarats = computeGoldsmithCaratBreakdown(multiCaratTx, 'gs-1', 'GOLD');
  assert.deepEqual(goldCarats, [
    {
      carat: '22K (916)',
      metalType: 'GOLD',
      issued: 50.0,
      received: 20.5,
      wastage: 0.75,
      pending: 28.75,
      transactionCount: 3,
    },
    {
      carat: '18K (750)',
      metalType: 'GOLD',
      issued: 18.25,
      received: 10.125,
      wastage: 0.375,
      pending: 7.75,
      transactionCount: 2,
    },
  ]);

  const silverCarats = computeGoldsmithCaratBreakdown(multiCaratTx, 'gs-1', 'SILVER');
  assert.deepEqual(silverCarats, [
    {
      carat: '99.9 Fine Silver',
      metalType: 'SILVER',
      issued: 100.0,
      received: 60.0,
      wastage: 2.0,
      pending: 38.0,
      transactionCount: 2,
    },
  ]);

  // Full Gold ledger keeps caratRunningBalance strictly segregated per carat even when carats interleave
  const fullGoldLedger = buildGoldsmithLedger(multiCaratTx, 'gs-1', 'GOLD');
  assert.deepEqual(
    fullGoldLedger.map((e) => ({
      id: e.transaction.transactionId,
      carat: e.transaction.carat,
      caratBal: e.caratRunningBalance,
    })),
    [
      { id: 'GS-20261110-100000', carat: '22K (916)', caratBal: 30.0 },
      { id: 'GS-20261112-100000', carat: '22K (916)', caratBal: 50.0 },
      { id: 'GS-20261115-100000', carat: '22K (916)', caratBal: 28.75 },
      { id: 'GS-20261116-100000', carat: '18K (750)', caratBal: 18.25 },
      { id: 'GS-20261118-100000', carat: '18K (750)', caratBal: 7.75 },
    ],
  );

  // Carat-filtered running ledger computes exact running balance for 18K (750) only
  const ledger18k = buildGoldsmithLedger(multiCaratTx, 'gs-1', 'GOLD', '18K (750)');
  assert.equal(ledger18k.length, 2);
  assert.deepEqual(
    ledger18k.map((e) => e.caratRunningBalance),
    [18.25, 7.75],
  );

  // Statement computes carat-wise running balance per row + carat-wise opening balances when startDate is mid-month
  const fullStmt = buildGoldsmithStatement(multiCaratTx, 'gs-1', 'GOLD', '2026-11-10', '2026-11-25');
  assert.equal(fullStmt.caratBreakdown.length, 2);
  assert.equal(fullStmt.closingBalance, 36.5); // 28.750 + 7.750
  assert.deepEqual(
    fullStmt.entries.map((e) => e.caratRunningBalance),
    [30.0, 50.0, 28.75, 18.25, 7.75],
  );

  const midRangeStmt = buildGoldsmithStatement(multiCaratTx, 'gs-1', 'GOLD', '2026-11-15', '2026-11-25');
  assert.deepEqual(midRangeStmt.openingBalancesByCarat, [
    { carat: '22K (916)', openingBalance: 50.0 },
  ]);
  assert.deepEqual(
    midRangeStmt.entries.map((e) => ({
      carat: e.transaction.carat,
      caratBal: e.caratRunningBalance,
    })),
    [
      { carat: '22K (916)', caratBal: 28.75 },
      { carat: '18K (750)', caratBal: 18.25 },
      { carat: '18K (750)', caratBal: 7.75 },
    ],
  );
});


