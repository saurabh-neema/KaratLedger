import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Hammer,
  Printer,
  Scissors,
} from 'lucide-react';
import type {
  DatabaseState,
  MetalType,
  PrintReportRequest,
  SummaryPeriod,
} from '../types/models';
import { computeDashboardMetrics, type DashboardMetrics } from '../lib/ledger';
import {
  formatDisplayDate,
  formatRupees,
  formatWeight,
  getTodayIsoDate,
} from '../lib/precision';

interface DashboardViewProps {
  db: DatabaseState;
  onOpenGoldsmith: (goldsmithId: string, metalType: MetalType) => void;
  onToggleKarigarWorkStatus: (transactionId: string) => void;
  onPrint: (req: PrintReportRequest) => void;
}

const PERIODS: { id: SummaryPeriod; label: string }[] = [
  { id: 'DAILY', label: 'Daily' },
  { id: 'WEEKLY', label: 'Weekly' },
  { id: 'MONTHLY', label: 'Monthly' },
  { id: 'YEARLY', label: 'Yearly' },
];

export function DashboardView({
  db,
  onOpenGoldsmith,
  onToggleKarigarWorkStatus,
  onPrint,
}: DashboardViewProps) {
  const [period, setPeriod] = useState<SummaryPeriod>('MONTHLY');
  const today = getTodayIsoDate();

  // Compute Gold and Silver ledgers strictly independently — NEVER combine weights or totals!
  const goldMetrics = computeDashboardMetrics({
    metalType: 'GOLD',
    period,
    referenceDate: today,
    goldsmiths: db.goldsmiths,
    transactions: db.goldsmithTransactions,
    dieCuttingRecords: db.dieCuttingRecords,
    machiningRecords: db.machiningRecords,
  });

  const silverMetrics = computeDashboardMetrics({
    metalType: 'SILVER',
    period,
    referenceDate: today,
    goldsmiths: db.goldsmiths,
    transactions: db.goldsmithTransactions,
    dieCuttingRecords: db.dieCuttingRecords,
    machiningRecords: db.machiningRecords,
  });

  const allWipJobs = [...goldMetrics.wipKarigarJobs, ...silverMetrics.wipKarigarJobs].sort((a, b) => {
    const dateCmp = b.transaction.transactionDate.localeCompare(a.transaction.transactionDate);
    if (dateCmp !== 0) return dateCmp;
    return b.transaction.createdAt.localeCompare(a.transaction.createdAt);
  });

  const allFinishedJobs = [
    ...goldMetrics.finishedKarigarJobs,
    ...silverMetrics.finishedKarigarJobs,
  ].sort((a, b) => {
    const dateCmp = b.transaction.transactionDate.localeCompare(a.transaction.transactionDate);
    if (dateCmp !== 0) return dateCmp;
    return b.transaction.createdAt.localeCompare(a.transaction.createdAt);
  });

  return (
    <div className="space-y-6">
      {/* Clean Workspace Header — No Default Metal Toggle or Die Cutting Button */}
      <div>
        <p className="text-xs font-semibold text-[#8A5D0F]">
          Gold &amp; Silver Operations · Strictly Segregated Ledgers
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight mt-0.5">
          Workshop Dashboard
        </h1>
      </div>

      {/* Operational Overview Cards (Karigar WIP Ornaments / Die Cutting Summary / Completed Ornaments) */}
      <section aria-label="Workshop overview" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Work in Progress (Issued to Karigar with Ornament Name — Gold & Silver tagged separately) */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Work in Progress (Karigars)
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <p
                    className="text-3xl font-bold font-mono-num text-slate-950"
                    data-testid="dash-wip-count"
                  >
                    {allWipJobs.length}
                  </p>
                  <span className="text-xs font-mono-num text-slate-500">
                    Gold {goldMetrics.wipKarigarJobs.length} · Silver {silverMetrics.wipKarigarJobs.length}
                  </span>
                </div>
              </div>
              <span className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
                <Hammer className="w-5 h-5" />
              </span>
            </div>

            {allWipJobs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No ornaments currently in progress with karigars.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100" data-testid="dash-wip-list">
                {allWipJobs.slice(0, 5).map(({ transaction: tx, goldsmithName }) => {
                  const isGold = tx.metalType === 'GOLD';
                  return (
                    <li key={tx.transactionId} className="py-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenGoldsmith(tx.goldsmithId, tx.metalType)}
                        className="min-w-0 flex-1 text-left hover:opacity-80 transition-opacity"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                              isGold
                                ? 'bg-amber-50 text-[#8A5D0F] border border-amber-200'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            {isGold ? 'Gold' : 'Silver'}
                          </span>
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {tx.ornamentName}
                          </p>
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {goldsmithName} · {tx.carat} · {formatDisplayDate(tx.transactionDate)}
                        </p>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          {formatWeight(tx.weight)}
                        </span>
                        <button
                          type="button"
                          aria-label={`Mark ${tx.ornamentName} finished`}
                          title="Mark Finished"
                          onClick={() => onToggleKarigarWorkStatus(tx.transactionId)}
                          className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 flex items-center justify-center transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* 2. Die Cutting Overview (Strictly Segregated Gold & Silver rows — No Die Cutting button on Dashboard) */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Die Cutting ({period.toLowerCase()})
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Segregated Gold &amp; Silver balances &amp; charges (₹)
                </p>
              </div>
              <span className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 flex items-center justify-center shrink-0">
                <Scissors className="w-5 h-5" />
              </span>
            </div>

            <div className="space-y-3">
              {/* Gold Die Cutting Row */}
              <div className="rounded-xl border border-[#E7D8B6] bg-[#FFFDF7] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#8A5D0F]">Gold Die Cutting</span>
                  <span
                    data-testid="dash-die-gold-rupees"
                    className="font-mono-num text-sm font-bold text-slate-950"
                  >
                    {formatRupees(goldMetrics.dieCuttingTotalsInPeriod.totalAmountRupees)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <p className="text-slate-500">Issued</p>
                    <p className="font-mono-num font-semibold text-slate-900">
                      {formatWeight(goldMetrics.dieCuttingTotalsInPeriod.totalIssued)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Received</p>
                    <p className="font-mono-num font-semibold text-emerald-800">
                      {formatWeight(goldMetrics.dieCuttingTotalsInPeriod.totalReceived)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-slate-500">Diff</p>
                    <p className="font-mono-num font-semibold text-amber-800">
                      {formatWeight(goldMetrics.dieCuttingTotalsInPeriod.totalDifference)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Silver Die Cutting Row */}
              <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Silver Die Cutting</span>
                  <span
                    data-testid="dash-die-silver-rupees"
                    className="font-mono-num text-sm font-bold text-slate-950"
                  >
                    {formatRupees(silverMetrics.dieCuttingTotalsInPeriod.totalAmountRupees)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <p className="text-slate-500">Issued</p>
                    <p className="font-mono-num font-semibold text-slate-900">
                      {formatWeight(silverMetrics.dieCuttingTotalsInPeriod.totalIssued)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Received</p>
                    <p className="font-mono-num font-semibold text-emerald-800">
                      {formatWeight(silverMetrics.dieCuttingTotalsInPeriod.totalReceived)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-slate-500">Diff</p>
                    <p className="font-mono-num font-semibold text-amber-800">
                      {formatWeight(silverMetrics.dieCuttingTotalsInPeriod.totalDifference)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 3. Completed Karigar Ornament Work */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Finished Ornaments
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <p
                    className="text-3xl font-bold font-mono-num text-slate-950"
                    data-testid="dash-finished-count"
                  >
                    {allFinishedJobs.length}
                  </p>
                  <span className="text-xs font-mono-num text-slate-500">
                    Gold {goldMetrics.finishedKarigarJobs.length} · Silver {silverMetrics.finishedKarigarJobs.length}
                  </span>
                </div>
              </div>
              <span className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </span>
            </div>

            {allFinishedJobs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No completed karigar ornament issues yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {allFinishedJobs.slice(0, 5).map(({ transaction: tx, goldsmithName }) => {
                  const isGold = tx.metalType === 'GOLD';
                  return (
                    <li key={tx.transactionId}>
                      <button
                        type="button"
                        onClick={() => onOpenGoldsmith(tx.goldsmithId, tx.metalType)}
                        className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded-lg px-1.5 -mx-1.5 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                                isGold
                                  ? 'bg-amber-50 text-[#8A5D0F] border border-amber-200'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              {isGold ? 'Gold' : 'Silver'}
                            </span>
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {tx.ornamentName}
                            </p>
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {goldsmithName} · {tx.carat} · Completed
                          </p>
                        </div>
                        <span className="text-xs font-mono-num font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                          {formatWeight(tx.weight)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Work Summary Analytics (Daily | Weekly | Monthly | Yearly) — Strictly Segregated Gold & Silver Panels */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Work Summary Analytics
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Window: {goldMetrics.dateRange.label} · Gold &amp; Silver ledgers kept strictly separate
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Work summary period"
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 self-start md:self-auto"
          >
            {PERIODS.map((p) => {
              const active = period === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPeriod(p.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <SegregatedMetalSummaryCard
            metalType="GOLD"
            metrics={goldMetrics}
            period={period}
            onPrint={() =>
              onPrint({
                kind: 'WORK_SUMMARY',
                metalType: 'GOLD',
                period,
                referenceDate: today,
              })
            }
          />
          <SegregatedMetalSummaryCard
            metalType="SILVER"
            metrics={silverMetrics}
            period={period}
            onPrint={() =>
              onPrint({
                kind: 'WORK_SUMMARY',
                metalType: 'SILVER',
                period,
                referenceDate: today,
              })
            }
          />
        </div>
      </section>
    </div>
  );
}

function SegregatedMetalSummaryCard({
  metalType,
  metrics,
  period,
  onPrint,
}: {
  metalType: MetalType;
  metrics: DashboardMetrics;
  period: SummaryPeriod;
  onPrint: () => void;
}) {
  const isGold = metalType === 'GOLD';
  const metalLabel = isGold ? 'Gold' : 'Silver';
  const surfaceClass = isGold
    ? 'bg-[#FFFDF7] border-[#E7D8B6]'
    : 'bg-[#F8FAFC] border-slate-200';
  const accentText = isGold ? 'text-[#8A5D0F]' : 'text-slate-700';

  const metalKey = metalType.toLowerCase();

  const flowMax = Math.max(
    metrics.metalIssuedToKarigars,
    metrics.metalIssuedToOthers,
    metrics.metalReceived,
    metrics.machiningWastage,
    metrics.machiningDust,
    1,
  );
  const karigarIssuedPct = Math.min(100, (metrics.metalIssuedToKarigars / flowMax) * 100);
  const othersIssuedPct = Math.min(100, (metrics.metalIssuedToOthers / flowMax) * 100);
  const receivedPct = Math.min(100, (metrics.metalReceived / flowMax) * 100);
  const wastagePct = Math.min(100, (metrics.machiningWastage / flowMax) * 100);
  const dustPct = Math.min(100, (metrics.machiningDust / flowMax) * 100);

  return (
    <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${surfaceClass}`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className={`text-xs font-semibold ${accentText}`}>
            {metalLabel} Segregated Ledger
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {period.charAt(0) + period.slice(1).toLowerCase()} weight flow · Karigars vs. Others separated
          </p>
        </div>
        <button
          type="button"
          onClick={onPrint}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Printer className="w-3.5 h-3.5" />
          Print {metalLabel}
        </button>
      </div>

      {/* Segregated Issuance Split: Karigars vs. Others (Die Cutting + Machining & Enamel) */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
        data-testid={`dash-issued-split-${metalKey}`}
      >
        <div
          className={`p-3.5 rounded-xl bg-white border-2 ${
            isGold ? 'border-[#D7B97A]' : 'border-slate-300'
          }`}
          data-testid={`dash-issued-karigars-card-${metalKey}`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className={`text-[11px] font-semibold ${accentText}`}>
              {metalLabel} Issued — Karigars
            </p>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
              Goldsmiths
            </span>
          </div>
          <p
            className="mt-1.5 text-xl font-bold font-mono-num text-slate-950"
            data-testid={`dash-issued-karigars-${metalKey}`}
          >
            {formatWeight(metrics.metalIssuedToKarigars)}
          </p>
          <p className="text-[10px] text-slate-500 mt-1 font-mono-num">
            Recv {formatWeight(metrics.metalReceived)} · Bal {formatWeight(metrics.netWeightBalance)}
          </p>
        </div>

        <div
          className="p-3.5 rounded-xl bg-white border-2 border-indigo-200/90"
          data-testid={`dash-issued-others-card-${metalKey}`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-indigo-800">
              {metalLabel} Issued — Others
            </p>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
              Workshops
            </span>
          </div>
          <p
            className="mt-1.5 text-xl font-bold font-mono-num text-indigo-950"
            data-testid={`dash-issued-others-${metalKey}`}
          >
            {formatWeight(metrics.metalIssuedToOthers)}
          </p>
          <p
            className="text-[10px] text-slate-600 mt-1 font-mono-num"
            data-testid={`dash-issued-others-breakdown-${metalKey}`}
          >
            Die Cut {formatWeight(metrics.dieCuttingIssued)} · Mach {formatWeight(metrics.machiningIssued)}
          </p>
        </div>
      </div>

      {/* Secondary KPI Grid (6 balanced cards — Karigar Returns, Die Cutting, Machining Wastage vs Dust) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Karigar Received</p>
          <p className="mt-1 text-base font-bold font-mono-num text-emerald-800">
            {formatWeight(metrics.metalReceived)}
          </p>
          <p className="text-[10px] text-amber-800 mt-0.5 font-mono-num">
            Wastage {formatWeight(metrics.karigarWastage)}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Karigar Net Balance</p>
          <p
            className="mt-1 text-base font-bold font-mono-num text-slate-950"
            data-testid={`dash-net-balance-${metalKey}`}
          >
            {formatWeight(metrics.netWeightBalance)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">With goldsmiths</p>
        </div>

        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Die Cutting (₹)</p>
          <p className="mt-1 text-base font-bold font-mono-num text-slate-950">
            {formatRupees(metrics.dieCuttingTotalsInPeriod.totalAmountRupees)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5 font-mono-num">
            Diff {formatWeight(metrics.dieCuttingTotalsInPeriod.totalDifference)}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Machining Recv</p>
          <p className="mt-1 text-base font-bold font-mono-num text-emerald-800">
            {formatWeight(metrics.machiningTotalReceived)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5 font-mono-num">
            Enm {formatWeight(metrics.machiningEnamelWeight)} · Pend {formatWeight(metrics.machiningPendingBalance)}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Machining Wastage</p>
          <p className="mt-1 text-base font-bold font-mono-num text-amber-800">
            {formatWeight(metrics.machiningWastage)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">Shop charge</p>
        </div>

        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <p className="text-[11px] text-slate-500">Dust Returned</p>
          <p className="mt-1 text-base font-bold font-mono-num text-teal-800">
            {formatWeight(metrics.machiningDust)}
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5 font-mono-num leading-snug">
            {metrics.machiningDustByCarat.length > 0
              ? metrics.machiningDustByCarat
                  .map((b) => `${b.carat.split(' ')[0]}: ${formatWeight(b.totalDust, false)}`)
                  .join(' · ')
              : 'Received back'}
          </p>
        </div>
      </div>

      {/* Horizontal Weight Flow Comparison — Karigars vs. Others strictly separated */}
      <div className="space-y-2 pt-1">
        {[
          {
            label: `${metalLabel} Issued — Karigars (Goldsmiths)`,
            value: formatWeight(metrics.metalIssuedToKarigars),
            pct: karigarIssuedPct,
            barColor: isGold ? 'bg-[#9A6B16]' : 'bg-[#334155]',
          },
          {
            label: `${metalLabel} Issued — Others (Die Cutting + Machining)`,
            value: formatWeight(metrics.metalIssuedToOthers),
            pct: othersIssuedPct,
            barColor: 'bg-indigo-600',
          },
          {
            label: `${metalLabel} Received — Karigars (Credit)`,
            value: formatWeight(metrics.metalReceived),
            pct: receivedPct,
            barColor: 'bg-emerald-700',
          },
          {
            label: 'Machining Wastage (Charge)',
            value: formatWeight(metrics.machiningWastage),
            pct: wastagePct,
            barColor: 'bg-amber-600',
          },
          {
            label: 'Machining Dust Returned (Metal Back)',
            value: formatWeight(metrics.machiningDust),
            pct: dustPct,
            barColor: 'bg-teal-700',
          },
        ].map((row) => (
          <div key={row.label} className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">{row.label}</span>
              <span className="font-mono-num font-semibold text-slate-900">{row.value}</span>
            </div>
            <div className="h-2 w-full rounded-full bg-white/90 border border-slate-200/60 overflow-hidden">
              <div
                className={`h-full rounded-full ${row.barColor} transition-all duration-200`}
                style={{ width: `${row.pct}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
