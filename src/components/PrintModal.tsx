import { useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { DatabaseState, PrintReportRequest } from '../types/models';
import {
  buildGoldsmithStatement,
  computeDashboardMetrics,
  computeDieCuttingTotals,
  computeMachiningTotals,
} from '../lib/ledger';
import {
  calculateMachiningReceiptSummary,
  formatCompactDateTime,
  formatDisplayDate,
  formatRupees,
  formatWeight,
} from '../lib/precision';
import { exportReportPdf, type PaperFormat } from '../lib/pdfExport';

interface PrintModalProps {
  db: DatabaseState;
  request: PrintReportRequest;
  onClose: () => void;
}

export function PrintModal({ db, request, onClose }: PrintModalProps) {
  const [paperFormat, setPaperFormat] = useState<PaperFormat>('A4');
  const [exportNote, setExportNote] = useState<string | null>(null);

  const handleSavePdf = () => {
    const file = exportReportPdf(db, request, paperFormat);
    setExportNote(`Saved ${file}`);
  };

  const handleDirectPrint = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-preview-title"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden print-only-container">
        {/* Controls Toolbar (hidden during window.print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <h2 id="print-preview-title" className="text-base font-semibold text-slate-950">
              Print Preview & PDF Export
            </h2>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/80 border border-slate-200">
              <button
                type="button"
                aria-pressed={paperFormat === 'A4'}
                onClick={() => setPaperFormat('A4')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                  paperFormat === 'A4' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                A4 Sheet
              </button>
              <button
                type="button"
                aria-pressed={paperFormat === 'THERMAL_80MM'}
                onClick={() => setPaperFormat('THERMAL_80MM')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                  paperFormat === 'THERMAL_80MM' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                80mm Thermal
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSavePdf}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Save PDF
            </button>
            <button
              type="button"
              onClick={handleDirectPrint}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Print Now
            </button>
            <button
              type="button"
              aria-label="Close print preview"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {exportNote && (
          <div className="no-print px-5 py-2 bg-emerald-50 border-b border-emerald-200 text-xs font-medium text-emerald-800">
            {exportNote}
          </div>
        )}

        {/* Printable Document Surface */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/70">
          <article
            className={`mx-auto bg-white border border-slate-200 p-6 sm:p-8 text-slate-900 ${
              paperFormat === 'THERMAL_80MM' ? 'max-w-[330px] text-xs print-thermal' : 'max-w-3xl text-sm'
            }`}
          >
            {/* Company Header from Profile */}
            <header className="border-b border-slate-300 pb-4 mb-5 space-y-1">
              <h3 className="font-display text-lg sm:text-xl font-bold text-slate-950">
                {db.profile.companyName || 'Jewellery Manufacturing Unit'}
              </h3>
              <p className="text-xs text-slate-600">{db.profile.businessAddress}</p>
              <p className="text-xs text-slate-600 font-mono-num">
                Mobile: {db.profile.mobileNumber || '—'} · Email: {db.profile.emailAddress || '—'}
              </p>
            </header>

            <ReportBody db={db} request={request} isThermal={paperFormat === 'THERMAL_80MM'} />

            <footer className="mt-8 pt-4 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
              <span>Generated offline via KaratLedger</span>
              <span className="font-mono-num">{new Date().toLocaleString('en-IN')}</span>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
}

function ReportBody({
  db,
  request,
  isThermal,
}: {
  db: DatabaseState;
  request: PrintReportRequest;
  isThermal: boolean;
}) {
  if (request.kind === 'DIE_CUTTING_REPORT') {
    const { filtered, totals } = computeDieCuttingTotals(
      db.dieCuttingRecords,
      request.metalType,
      request.startDate,
      request.endDate,
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="font-display text-base font-bold text-slate-950">
            Die Cutting Report — {request.metalType === 'GOLD' ? 'Gold' : 'Silver'}
          </h4>
          <p className="text-xs font-mono-num text-slate-600">
            {formatDisplayDate(request.startDate)} – {formatDisplayDate(request.endDate)}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-300 text-xs text-slate-600">
                <th className="py-2 pr-2">Date / Type</th>
                <th className="py-2 px-2">Die Cutter &amp; Item</th>
                <th className="py-2 px-2 text-right">Debit (g)</th>
                <th className="py-2 px-2 text-right">Credit (g)</th>
                <th className="py-2 pl-2 text-right">Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    No {request.metalType.toLowerCase()} die cutting records in this date range.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const isCompleted = r.status === 'COMPLETED';
                  return (
                    <tr key={r.transactionId}>
                      <td className="py-2 pr-2 font-mono-num text-xs">
                        <div>
                          {r.transactionId} · {isCompleted ? 'DONE' : 'PEND'}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Iss: {formatCompactDateTime(r.createdAt)}
                        </div>
                        {isCompleted && r.receivedAt && (
                          <div className="text-[10px] text-emerald-700">
                            Rcv: {formatCompactDateTime(r.receivedAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-xs">
                        <div className="font-medium text-slate-900">{r.vendorName}</div>
                        <div className="text-slate-500">{r.itemName}</div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num">
                        {r.metalIssued > 0 ? formatWeight(r.metalIssued, false) : '—'}
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num">
                        {isCompleted ? formatWeight(r.metalReceived, false) : '—'}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono-num font-semibold">
                        {isCompleted ? formatRupees(r.amountRupees) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-300 pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs sm:text-sm font-semibold">
          <div>
            <div className="text-slate-500 font-normal">Total Issued</div>
            <div className="font-mono-num">{formatWeight(totals.totalIssued)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Total Received</div>
            <div className="font-mono-num">{formatWeight(totals.totalReceived)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Net Difference</div>
            <div className="font-mono-num">{formatWeight(totals.totalDifference)}</div>
          </div>
          <div className="sm:text-right">
            <div className="text-slate-500 font-normal">Total Charges (₹)</div>
            <div className="font-mono-num">{formatRupees(totals.totalAmountRupees)}</div>
          </div>
        </div>
      </div>
    );
  }

  if (request.kind === 'GOLDSMITH_STATEMENT') {
    const gs = db.goldsmiths.find((g) => g.id === request.goldsmithId);
    const stmt = buildGoldsmithStatement(
      db.goldsmithTransactions,
      request.goldsmithId,
      request.metalType,
      request.startDate,
      request.endDate,
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h4 className="font-display text-base font-bold text-slate-950">
              Goldsmith Account Statement ({request.metalType === 'GOLD' ? 'Gold' : 'Silver'} Ledger)
            </h4>
            <p className="text-xs text-slate-600">
              Karigar: <strong className="text-slate-950">{gs?.name || 'Unknown'}</strong> · {gs?.mobileNumber || '—'}
            </p>
          </div>
          <p className="text-xs font-mono-num text-slate-600">
            {formatDisplayDate(request.startDate)} – {formatDisplayDate(request.endDate)}
          </p>
        </div>

        <div className="px-3 py-2 bg-slate-50 border border-slate-200 space-y-1">
          <div className="flex items-center justify-between font-medium">
            <span>Opening Balance ({request.metalType === 'GOLD' ? 'Gold' : 'Silver'})</span>
            <span className="font-mono-num font-semibold">{formatWeight(stmt.openingBalance)}</span>
          </div>
          {stmt.openingBalancesByCarat.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 font-mono-num">
              {stmt.openingBalancesByCarat.map((ob) => (
                <span key={ob.carat}>
                  {ob.carat}: <strong className="text-slate-900">{formatWeight(ob.openingBalance)}</strong>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-300 text-xs text-slate-600">
                <th className="py-2 pr-2">Date / ID</th>
                <th className="py-2 px-2">Item &amp; Carat</th>
                <th className="py-2 px-2 text-right">Debit (g)</th>
                <th className="py-2 px-2 text-right">Credit (g)</th>
                <th className="py-2 px-2 text-right">Wastage (g)</th>
                {!isThermal && <th className="py-2 pl-2 text-right">Carat Bal (g)</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {stmt.entries.length === 0 ? (
                <tr>
                  <td colSpan={isThermal ? 5 : 6} className="py-4 text-center text-slate-500">
                    No {request.metalType.toLowerCase()} transactions recorded in this date range.
                  </td>
                </tr>
              ) : (
                stmt.entries.map((row) => (
                  <tr key={row.transaction.transactionId}>
                    <td className="py-2 pr-2 font-mono-num text-xs">
                      <div>{row.transaction.transactionDate}</div>
                      <div className="text-[10px] text-slate-500">{row.transaction.transactionId}</div>
                    </td>
                    <td className="py-2 px-2 text-xs">
                      <div className="font-medium text-slate-900">{row.transaction.itemName}</div>
                      {row.transaction.ornamentName && (
                        <div className="text-[11px] font-medium text-slate-700">
                          For: {row.transaction.ornamentName}
                        </div>
                      )}
                      <div className="text-slate-500">{row.transaction.carat}</div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num">
                      {row.debit > 0 ? formatWeight(row.debit, false) : '—'}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num">
                      {row.credit > 0 ? formatWeight(row.credit, false) : '—'}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num">
                      {row.wastage > 0 ? formatWeight(row.wastage, false) : '—'}
                    </td>
                    {!isThermal && (
                      <td
                        className="py-2 pl-2 text-right font-mono-num whitespace-nowrap"
                        data-testid={`stmt-carat-bal-${row.transaction.transactionId}`}
                      >
                        <div className="font-semibold text-slate-950">
                          {formatWeight(row.caratRunningBalance, false)}
                        </div>
                        <div className="text-[10px] text-slate-500 font-sans">
                          {row.transaction.carat}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-300 pt-3 space-y-1.5 text-xs sm:text-sm">
          <div className="flex justify-between">
            <span className="text-slate-600">Period Debit (Issued)</span>
            <span className="font-mono-num">{formatWeight(stmt.periodDebit)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Period Credit (Received)</span>
            <span className="font-mono-num">{formatWeight(stmt.periodCredit)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Period Allowed Wastage (Karigar Salary)</span>
            <span className="font-mono-num">{formatWeight(stmt.periodWastage)}</span>
          </div>
          <div className="flex justify-between font-bold text-slate-950 pt-1 border-t border-slate-200">
            <span>Closing Balance ({request.metalType === 'GOLD' ? 'Gold' : 'Silver'})</span>
            <span className="font-mono-num">{formatWeight(stmt.closingBalance)}</span>
          </div>
        </div>

        {/* Carat-Wise Metal Breakdown (Issued, Received, Wastage & Pending) */}
        {stmt.caratBreakdown.length > 0 && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <h5 className="text-xs font-bold text-slate-900">
              Carat-Wise {request.metalType === 'GOLD' ? 'Gold' : 'Silver'} Summary (As of {formatDisplayDate(request.endDate)})
            </h5>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-600">
                    <th className="py-1.5 pr-2">Carat / Purity</th>
                    <th className="py-1.5 px-2 text-right">Issued</th>
                    <th className="py-1.5 px-2 text-right">Received</th>
                    {!isThermal && <th className="py-1.5 px-2 text-right">Wastage</th>}
                    <th className="py-1.5 pl-2 text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {stmt.caratBreakdown.map((c) => (
                    <tr key={c.carat}>
                      <td className="py-1.5 pr-2 font-medium text-slate-900">{c.carat}</td>
                      <td className="py-1.5 px-2 text-right font-mono-num">
                        {formatWeight(c.issued, false)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono-num">
                        {formatWeight(c.received, false)}
                      </td>
                      {!isThermal && (
                        <td className="py-1.5 px-2 text-right font-mono-num">
                          {formatWeight(c.wastage, false)}
                        </td>
                      )}
                      <td className="py-1.5 pl-2 text-right font-mono-num font-bold text-slate-950">
                        {formatWeight(c.pending, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (request.kind === 'MACHINING_REPORT') {
    const { filtered, totals } = computeMachiningTotals(
      db.machiningRecords,
      request.metalType,
      request.startDate,
      request.endDate,
      request.shopName,
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h4 className="font-display text-base font-bold text-slate-950">
              Machining &amp; Enamel Report — {request.metalType === 'GOLD' ? 'Gold' : 'Silver'}
            </h4>
            {request.shopName && (
              <p className="text-xs text-slate-600">
                Shop: <strong className="text-slate-900">{request.shopName}</strong>
              </p>
            )}
          </div>
          <p className="text-xs font-mono-num text-slate-600">
            {formatDisplayDate(request.startDate)} – {formatDisplayDate(request.endDate)}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-300 text-xs text-slate-600">
                <th className="py-2 pr-2">ID &amp; Timestamps</th>
                <th className="py-2 px-2">Shop, Item &amp; Carat</th>
                <th className="py-2 px-1.5 text-right">Issued</th>
                <th className="py-2 px-1.5 text-right">Enamel</th>
                <th className="py-2 px-1.5 text-right">Total Recv</th>
                <th className="py-2 px-1.5 text-right">Wastage (Chg)</th>
                <th className="py-2 pl-1.5 text-right">Dust (Back)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-slate-500">
                    No {request.metalType.toLowerCase()} machining &amp; enamel records in this range.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const isCompleted = r.status === 'COMPLETED';
                  const summary = isCompleted
                    ? calculateMachiningReceiptSummary(
                        r.enamelWeight,
                        r.totalWeightReceived,
                        r.wastageWeight,
                        r.dustWeight,
                      )
                    : null;
                  return (
                    <tr key={r.transactionId}>
                      <td className="py-2 pr-2 font-mono-num text-xs">
                        <div>
                          {r.transactionId} · {isCompleted ? 'DONE' : 'PEND'}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Iss: {formatCompactDateTime(r.createdAt)}
                        </div>
                        {isCompleted && r.receivedAt && (
                          <div className="text-[10px] text-emerald-700">
                            Rcv: {formatCompactDateTime(r.receivedAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-xs">
                        <div className="font-medium text-slate-900">{r.shopName}</div>
                        <div className="text-slate-600">
                          {r.itemName} · {r.carat}
                        </div>
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono-num">
                        {r.weightIssued > 0 ? formatWeight(r.weightIssued, false) : '—'}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono-num">
                        {isCompleted ? formatWeight(r.enamelWeight, false) : '—'}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono-num">
                        {isCompleted ? (
                          <div>
                            <div className="font-semibold">
                              {formatWeight(r.totalWeightReceived, false)}
                            </div>
                            {summary && !isThermal && (
                              <div className="text-[10px] text-slate-500">
                                Net {formatWeight(summary.netMetalReceived, false)}
                              </div>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono-num text-xs">
                        {isCompleted ? formatWeight(r.wastageWeight, false) : '—'}
                      </td>
                      <td className="py-2 pl-1.5 text-right font-mono-num text-xs font-semibold">
                        {isCompleted ? formatWeight(r.dustWeight, false) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-300 pt-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs sm:text-sm font-semibold">
          <div>
            <div className="text-slate-500 font-normal">Total Issued</div>
            <div className="font-mono-num">{formatWeight(totals.totalIssued)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Total Enamel</div>
            <div className="font-mono-num">{formatWeight(totals.totalEnamelWeight)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Total Weight Received</div>
            <div className="font-mono-num">{formatWeight(totals.totalWeightReceived)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Wastage (Shop Charge)</div>
            <div className="font-mono-num">{formatWeight(totals.totalWastage)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Dust Returned (Metal Back)</div>
            <div className="font-mono-num">{formatWeight(totals.totalDust)}</div>
          </div>
          <div>
            <div className="text-slate-500 font-normal">Pending Metal Balance</div>
            <div className="font-mono-num">{formatWeight(totals.pendingMetalBalance)}</div>
          </div>
        </div>

        {/* Carat-Wise Dust Returned Record */}
        <div className="border-t border-slate-200 pt-3 space-y-2">
          <h5 className="text-xs font-bold text-slate-900">
            Dust Returned — Carat-Wise Record ({request.metalType === 'GOLD' ? 'Gold' : 'Silver'})
          </h5>
          {totals.dustByCarat.length === 0 ? (
            <p className="text-xs text-slate-500">No dust returned in this period.</p>
          ) : (
            <dl className="divide-y divide-slate-200 border border-slate-200 text-xs">
              {totals.dustByCarat.map((b) => (
                <div key={b.carat} className="flex items-center justify-between px-3 py-1.5">
                  <dt className="text-slate-700 font-medium">
                    {b.carat} ({b.receiptCount} {b.receiptCount === 1 ? 'receipt' : 'receipts'})
                  </dt>
                  <dd className="font-mono-num font-bold text-slate-950">
                    {formatWeight(b.totalDust)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    );
  }

  // WORK_SUMMARY
  const metrics = computeDashboardMetrics({
    metalType: request.metalType,
    period: request.period,
    referenceDate: request.referenceDate,
    goldsmiths: db.goldsmiths,
    transactions: db.goldsmithTransactions,
    dieCuttingRecords: db.dieCuttingRecords,
    machiningRecords: db.machiningRecords,
  });

  const metalWord = request.metalType === 'GOLD' ? 'Gold' : 'Silver';
  const rows: [string, string][] = [
    ['Metal Ledger', `${metalWord} (Segregated)`],
    ['Period', `${request.period} — ${metrics.dateRange.label}`],
    ['Karigar Work in Progress (Active Ornaments)', String(metrics.wipKarigarJobs.length)],
    ['Finished Karigar Ornaments', String(metrics.finishedKarigarJobs.length)],
    [`${metalWord} Issued — Karigars (Goldsmiths)`, formatWeight(metrics.metalIssuedToKarigars)],
    [`${metalWord} Received — Karigars (Credit)`, formatWeight(metrics.metalReceived)],
    ['Karigar Allowed Wastage (Salary)', formatWeight(metrics.karigarWastage)],
    ['Karigar Net Weight Balance', formatWeight(metrics.netWeightBalance)],
    [`${metalWord} Issued — Others (Die Cutting + Machining)`, formatWeight(metrics.metalIssuedToOthers)],
    ['  Die Cutting Issued', formatWeight(metrics.dieCuttingIssued)],
    ['  Die Cutting Received', formatWeight(metrics.dieCuttingTotalsInPeriod.totalReceived)],
    ['  Die Cutting Difference', formatWeight(metrics.dieCuttingTotalsInPeriod.totalDifference)],
    ['  Die Cutting Charges Paid (₹)', formatRupees(metrics.dieCuttingTotalsInPeriod.totalAmountRupees)],
    ['  Machining & Enamel Issued', formatWeight(metrics.machiningIssued)],
    ['  Machining & Enamel Received (Total)', formatWeight(metrics.machiningTotalReceived)],
    ['  Machining & Enamel Weight', formatWeight(metrics.machiningEnamelWeight)],
    ['  Machining Pending Metal Balance', formatWeight(metrics.machiningPendingBalance)],
    ['  Machining Wastage (Shop Charge)', formatWeight(metrics.machiningWastage)],
    ['  Machining Dust Returned (Metal Back)', formatWeight(metrics.machiningDust)],
    ...metrics.machiningDustByCarat.map(
      (b): [string, string] => [`    Dust Returned — ${b.carat}`, formatWeight(b.totalDust)],
    ),
  ];

  return (
    <div className="space-y-4">
      <h4 className="font-display text-base font-bold text-slate-950">
        Work Summary Report — {request.metalType === 'GOLD' ? 'Gold' : 'Silver'}
      </h4>
      <dl className="divide-y divide-slate-200 border border-slate-200">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-4 px-3 py-2">
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-mono-num font-semibold text-slate-950">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
