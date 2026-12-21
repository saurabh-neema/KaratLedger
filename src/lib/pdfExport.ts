import { jsPDF } from 'jspdf';
import type { DatabaseState, PrintReportRequest } from '../types/models';
import {
  buildGoldsmithStatement,
  computeDashboardMetrics,
  computeDieCuttingTotals,
  computeMachiningTotals,
} from './ledger';
import {
  calculateMachiningReceiptSummary,
  formatCompactDateTime,
  formatDisplayDate,
  formatRupees,
  formatWeight,
} from './precision';

function formatPdfRupees(amount: number): string {
  return formatRupees(amount).replace('₹', 'Rs. ');
}

export type PaperFormat = 'A4' | 'THERMAL_80MM';

function drawCompanyHeader(doc: jsPDF, db: DatabaseState, maxWidth: number, startY: number): number {
  const { profile } = db;
  let y = startY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(maxWidth < 90 ? 11 : 15);
  doc.text(profile.companyName || 'Jewellery Manufacturing Unit', 12, y);
  y += maxWidth < 90 ? 4.5 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(maxWidth < 90 ? 7.5 : 9);
  const addrLines = doc.splitTextToSize(profile.businessAddress || '', maxWidth - 24);
  doc.text(addrLines, 12, y);
  y += addrLines.length * (maxWidth < 90 ? 3.5 : 4.2);

  const contactLine = `Mobile: ${profile.mobileNumber || '—'}  |  Email: ${profile.emailAddress || '—'}`;
  const contactLines = doc.splitTextToSize(contactLine, maxWidth - 24);
  doc.text(contactLines, 12, y);
  y += contactLines.length * (maxWidth < 90 ? 3.5 : 4.5) + 2;

  doc.setDrawColor(180);
  doc.line(12, y, maxWidth - 12, y);
  return y + 5;
}

export function exportReportPdf(
  db: DatabaseState,
  request: PrintReportRequest,
  paperFormat: PaperFormat,
): string {
  const isThermal = paperFormat === 'THERMAL_80MM';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: isThermal ? [80, 220] : 'a4',
  });

  const pageWidth = isThermal ? 80 : 210;
  let y = drawCompanyHeader(doc, db, pageWidth, 14);
  const lineH = isThermal ? 4.2 : 5.6;
  const bodySize = isThermal ? 7.5 : 9.5;
  const headingSize = isThermal ? 9.5 : 12;

  const ensureSpace = (needed: number) => {
    const limit = isThermal ? 210 : 282;
    if (y + needed > limit) {
      doc.addPage();
      y = 14;
    }
  };

  let filename = 'KaratLedger-Report.pdf';

  if (request.kind === 'DIE_CUTTING_REPORT') {
    const { filtered, totals } = computeDieCuttingTotals(
      db.dieCuttingRecords,
      request.metalType,
      request.startDate,
      request.endDate,
    );
    filename = `DieCutting-Report-${request.metalType}-${request.startDate}.pdf`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(headingSize);
    doc.text(`DIE CUTTING DETAILS REPORT (${request.metalType})`, 12, y);
    y += lineH + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodySize);
    doc.text(
      `Period: ${formatDisplayDate(request.startDate)} to ${formatDisplayDate(request.endDate)}`,
      12,
      y,
    );
    y += lineH + 2;

    if (filtered.length === 0) {
      doc.text('No die cutting records in this date range.', 12, y);
      y += lineH + 2;
    } else {
      for (const r of filtered) {
        ensureSpace(lineH * 3);
        const isCompleted = r.status === 'COMPLETED';
        doc.setFont('helvetica', 'bold');
        doc.text(
          `${r.transactionId} [${isCompleted ? 'COMPLETED' : 'PENDING'}] | ${r.vendorName} (${r.itemName})`,
          12,
          y,
        );
        y += lineH * 0.85;
        doc.setFont('helvetica', 'normal');
        const detailLine = isCompleted
          ? `Issued: ${formatWeight(r.metalIssued)} (${formatCompactDateTime(r.createdAt)}) | Recv: ${formatWeight(r.metalReceived)} (${formatCompactDateTime(r.receivedAt)}) | Charge: ${formatPdfRupees(r.amountRupees)}`
          : `Issued: ${formatWeight(r.metalIssued)} (${formatCompactDateTime(r.createdAt)}) | Status: Pending Receive`;
        const wrapped = doc.splitTextToSize(detailLine, pageWidth - 26);
        doc.text(wrapped, 14, y);
        y += wrapped.length * lineH * 0.85 + 1.2;
      }
    }

    ensureSpace(lineH * 5);
    doc.line(12, y, pageWidth - 12, y);
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Metal Issued: ${formatWeight(totals.totalIssued)}`, 12, y);
    y += lineH;
    doc.text(`Total Metal Received: ${formatWeight(totals.totalReceived)}`, 12, y);
    y += lineH;
    doc.text(`Net Weight Difference: ${formatWeight(totals.totalDifference)}`, 12, y);
    y += lineH;
    doc.text(`Total Charges Paid: ${formatPdfRupees(totals.totalAmountRupees)}`, 12, y);
  } else if (request.kind === 'GOLDSMITH_STATEMENT') {
    const gs = db.goldsmiths.find((g) => g.id === request.goldsmithId);
    const stmt = buildGoldsmithStatement(
      db.goldsmithTransactions,
      request.goldsmithId,
      request.metalType,
      request.startDate,
      request.endDate,
    );
    filename = `Statement-${(gs?.name || 'Karigar').replace(/\s+/g, '_')}-${request.metalType}.pdf`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(headingSize);
    doc.text(`GOLDSMITH ACCOUNT STATEMENT (${request.metalType})`, 12, y);
    y += lineH + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodySize);
    doc.text(`Goldsmith: ${gs?.name || 'Unknown'} (${gs?.mobileNumber || '—'})`, 12, y);
    y += lineH;
    doc.text(
      `Period: ${formatDisplayDate(request.startDate)} to ${formatDisplayDate(request.endDate)}`,
      12,
      y,
    );
    y += lineH + 2;

    doc.setFont('helvetica', 'bold');
    doc.text(`Opening Balance (${request.metalType}): ${formatWeight(stmt.openingBalance)}`, 12, y);
    y += lineH;
    if (stmt.openingBalancesByCarat.length > 0) {
      doc.setFont('helvetica', 'normal');
      const openCaratLine = stmt.openingBalancesByCarat
        .map((ob) => `${ob.carat}: ${formatWeight(ob.openingBalance)}`)
        .join('  |  ');
      const wrappedOpen = doc.splitTextToSize(`Opening by Carat: ${openCaratLine}`, pageWidth - 24);
      doc.text(wrappedOpen, 12, y);
      y += wrappedOpen.length * lineH * 0.85 + 1.5;
    } else {
      y += 1.5;
    }

    if (stmt.entries.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.text('No transactions recorded in this date range.', 12, y);
      y += lineH + 2;
    } else {
      for (const entry of stmt.entries) {
        ensureSpace(lineH * 2.4);
        const tx = entry.transaction;
        doc.setFont('helvetica', 'bold');
        const ornamentPart = tx.ornamentName ? ` [For: ${tx.ornamentName}]` : '';
        doc.text(
          `${tx.transactionDate} | ${tx.transactionId} | ${tx.itemName} (${tx.carat})${ornamentPart}`,
          12,
          y,
        );
        y += lineH * 0.85;
        doc.setFont('helvetica', 'normal');
        const typeLabel = tx.transactionType === 'DEBIT' ? 'DR (Issued)' : 'CR (Received)';
        const wastagePart = entry.wastage > 0 ? `  |  Wastage: ${formatWeight(entry.wastage)}` : '';
        const detailLine = `${typeLabel}: ${formatWeight(tx.weight)}${wastagePart}  |  Carat Bal (${tx.carat}): ${formatWeight(entry.caratRunningBalance)}`;
        const wrappedDetail = doc.splitTextToSize(detailLine, pageWidth - 26);
        doc.text(wrappedDetail, 14, y);
        y += wrappedDetail.length * lineH * 0.85 + 1.2;
      }
    }

    ensureSpace(lineH * 5);
    doc.line(12, y, pageWidth - 12, y);
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`Period Debit (Issued): ${formatWeight(stmt.periodDebit)}`, 12, y);
    y += lineH;
    doc.text(`Period Credit (Received): ${formatWeight(stmt.periodCredit)}`, 12, y);
    y += lineH;
    doc.text(`Period Allowed Wastage (Salary): ${formatWeight(stmt.periodWastage)}`, 12, y);
    y += lineH;
    doc.text(`Closing Balance (${request.metalType}): ${formatWeight(stmt.closingBalance)}`, 12, y);

    if (stmt.caratBreakdown.length > 0) {
      y += lineH + 2;
      ensureSpace(lineH * (2 + stmt.caratBreakdown.length));
      doc.setFont('helvetica', 'bold');
      doc.text(`CARAT-WISE ${request.metalType} SUMMARY (ISSUED / RECEIVED / PENDING)`, 12, y);
      y += lineH;
      doc.setFont('helvetica', 'normal');
      for (const c of stmt.caratBreakdown) {
        ensureSpace(lineH);
        const line = `${c.carat}: Issued ${formatWeight(c.issued)} | Recv ${formatWeight(c.received)} | Wast ${formatWeight(c.wastage)} | Pending ${formatWeight(c.pending)}`;
        const wrapped = doc.splitTextToSize(line, pageWidth - 26);
        doc.text(wrapped, 14, y);
        y += wrapped.length * lineH * 0.9 + 0.8;
      }
    }
  } else if (request.kind === 'MACHINING_REPORT') {
    const { filtered, totals } = computeMachiningTotals(
      db.machiningRecords,
      request.metalType,
      request.startDate,
      request.endDate,
      request.shopName,
    );
    filename = `Machining-Enamel-Report-${request.metalType}-${request.startDate}.pdf`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(headingSize);
    doc.text(`MACHINING & ENAMEL REPORT (${request.metalType})`, 12, y);
    y += lineH + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodySize);
    doc.text(
      `Period: ${formatDisplayDate(request.startDate)} to ${formatDisplayDate(request.endDate)}${
        request.shopName ? ` | Shop: ${request.shopName}` : ''
      }`,
      12,
      y,
    );
    y += lineH + 2;

    if (filtered.length === 0) {
      doc.text('No machining & enamel records in this range.', 12, y);
      y += lineH + 2;
    } else {
      for (const r of filtered) {
        ensureSpace(lineH * 3.2);
        const isCompleted = r.status === 'COMPLETED';
        doc.setFont('helvetica', 'bold');
        doc.text(
          `${r.transactionId} [${isCompleted ? 'COMPLETED' : 'PENDING'}] | ${r.shopName} | ${r.itemName} (${r.carat})`,
          12,
          y,
        );
        y += lineH * 0.85;
        doc.setFont('helvetica', 'normal');
        if (!isCompleted) {
          doc.text(
            `Issued: ${formatWeight(r.weightIssued)} (${formatCompactDateTime(r.createdAt)}) | Status: Pending Receive`,
            14,
            y,
          );
          y += lineH + 1;
        } else {
          const summary = calculateMachiningReceiptSummary(
            r.enamelWeight,
            r.totalWeightReceived,
            r.wastageWeight,
            r.dustWeight,
          );
          const line = `Iss: ${formatWeight(r.weightIssued)} (${formatCompactDateTime(r.createdAt)}) | Rcv (${formatCompactDateTime(r.receivedAt)}): Enamel ${formatWeight(r.enamelWeight)}, Total ${formatWeight(r.totalWeightReceived)} (Net ${formatWeight(summary.netMetalReceived)}) | Wastage (Chg): ${formatWeight(r.wastageWeight)} | Dust (Back): ${formatWeight(r.dustWeight)}`;
          const wrapped = doc.splitTextToSize(line, pageWidth - 26);
          doc.text(wrapped, 14, y);
          y += wrapped.length * lineH * 0.85 + 1.2;
        }
      }
    }

    ensureSpace(lineH * (7 + totals.dustByCarat.length));
    doc.line(12, y, pageWidth - 12, y);
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Issued: ${formatWeight(totals.totalIssued)}`, 12, y);
    y += lineH;
    doc.text(
      `Total Received: ${formatWeight(totals.totalWeightReceived)} (Enamel: ${formatWeight(totals.totalEnamelWeight)}, Net Metal: ${formatWeight(totals.totalNetMetalReceived)})`,
      12,
      y,
    );
    y += lineH;
    doc.text(`Machining Wastage (Shop Charge): ${formatWeight(totals.totalWastage)}`, 12, y);
    y += lineH;
    doc.text(`Dust Returned (Metal Back): ${formatWeight(totals.totalDust)}`, 12, y);
    y += lineH;
    doc.text(`Pending Metal Balance: ${formatWeight(totals.pendingMetalBalance)}`, 12, y);
    y += lineH + 2;

    doc.setFont('helvetica', 'bold');
    doc.text(`DUST RETURNED — CARAT-WISE RECORD (${request.metalType})`, 12, y);
    y += lineH;
    doc.setFont('helvetica', 'normal');
    if (totals.dustByCarat.length === 0) {
      doc.text('No dust returned in this period.', 14, y);
    } else {
      for (const b of totals.dustByCarat) {
        ensureSpace(lineH);
        doc.text(
          `${b.carat} (${b.receiptCount} ${b.receiptCount === 1 ? 'receipt' : 'receipts'}): ${formatWeight(b.totalDust)}`,
          14,
          y,
        );
        y += lineH;
      }
    }
  } else if (request.kind === 'WORK_SUMMARY') {
    const metrics = computeDashboardMetrics({
      metalType: request.metalType,
      period: request.period,
      referenceDate: request.referenceDate,
      goldsmiths: db.goldsmiths,
      transactions: db.goldsmithTransactions,
      dieCuttingRecords: db.dieCuttingRecords,
      machiningRecords: db.machiningRecords,
    });
    filename = `Work-Summary-${request.metalType}-${request.period}.pdf`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(headingSize);
    doc.text(`WORK SUMMARY REPORT — ${request.metalType} (${request.period})`, 12, y);
    y += lineH + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodySize);
    doc.text(`Window: ${metrics.dateRange.label}`, 12, y);
    y += lineH + 2;

    const metalWord = request.metalType === 'GOLD' ? 'Gold' : 'Silver';
    const summaryRows: [string, string][] = [
      ['Active Karigar WIP Ornaments', String(metrics.wipKarigarJobs.length)],
      ['Finished Karigar Ornaments', String(metrics.finishedKarigarJobs.length)],
      [`${metalWord} Issued — Karigars (Goldsmiths)`, formatWeight(metrics.metalIssuedToKarigars)],
      [`${metalWord} Received — Karigars (Credit)`, formatWeight(metrics.metalReceived)],
      ['Karigar Allowed Wastage (Salary)', formatWeight(metrics.karigarWastage)],
      ['Karigar Net Weight Balance', formatWeight(metrics.netWeightBalance)],
      [`${metalWord} Issued — Others (Die + Machining)`, formatWeight(metrics.metalIssuedToOthers)],
      ['Die Cutting Issued', formatWeight(metrics.dieCuttingIssued)],
      ['Die Cutting Received', formatWeight(metrics.dieCuttingTotalsInPeriod.totalReceived)],
      ['Die Cutting Charges Paid', formatPdfRupees(metrics.dieCuttingTotalsInPeriod.totalAmountRupees)],
      ['Machining & Enamel Issued', formatWeight(metrics.machiningIssued)],
      ['Machining & Enamel Received', formatWeight(metrics.machiningTotalReceived)],
      ['Machining Enamel Weight', formatWeight(metrics.machiningEnamelWeight)],
      ['Machining Wastage (Charge)', formatWeight(metrics.machiningWastage)],
      ['Machining Dust Returned', formatWeight(metrics.machiningDust)],
      ...metrics.machiningDustByCarat.map(
        (b): [string, string] => [`Dust Returned (${b.carat})`, formatWeight(b.totalDust)],
      ),
    ];

    for (const [label, value] of summaryRows) {
      ensureSpace(lineH + 1);
      doc.setFont('helvetica', 'bold');
      doc.text(`${label}:`, 12, y);
      doc.setFont('helvetica', 'normal');
      doc.text(value, isThermal ? 52 : 95, y);
      y += lineH;
    }
  }

  doc.save(filename);
  return filename;
}
