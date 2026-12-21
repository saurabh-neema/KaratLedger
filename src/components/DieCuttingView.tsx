import { useEffect, useMemo, useState } from 'react';
import { Clock, IndianRupee, Lock, Plus, Printer, Trash2, UserPlus } from 'lucide-react';
import type {
  DatabaseState,
  DieCutter,
  DieCuttingRecord,
  MetalType,
  PrintReportRequest,
  TransactionType,
} from '../types/models';
import {
  completeDieCuttingIssue,
  computeDieCuttingTotals,
  getPendingIssuedDieCuttingRecords,
} from '../lib/ledger';
import {
  formatCompactDateTime,
  formatDisplayDateTime,
  formatRupees,
  formatWeight,
  generateDateTimeId,
  getTodayIsoDate,
  isValidDecimalWeightInput,
  isValidRupeesInput,
  parseRupeesInput,
  parseWeightInput,
  subtractWeights,
} from '../lib/precision';
import { MetalToggle } from './MetalToggle';

interface DieCuttingViewProps {
  db: DatabaseState;
  activeMetal: MetalType;
  onChangeMetal: (metal: MetalType) => void;
  onAddDieCutter: (name: string) => { cutter?: DieCutter; error?: string };
  onAddDieCuttingRecord: (record: DieCuttingRecord) => void;
  onCompleteDieCuttingRecord: (record: DieCuttingRecord) => void;
  onDeleteDieCuttingRecord: (transactionId: string) => void;
  onPrint: (req: PrintReportRequest) => void;
}

export function DieCuttingView({
  db,
  activeMetal,
  onChangeMetal,
  onAddDieCutter,
  onAddDieCuttingRecord,
  onCompleteDieCuttingRecord,
  onDeleteDieCuttingRecord,
  onPrint,
}: DieCuttingViewProps) {
  const today = getTodayIsoDate();
  const monthStart = `${today.slice(0, 8)}01`;

  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [filterCutterName, setFilterCutterName] = useState<string>('');

  // Entry form state
  const [formMetal, setFormMetal] = useState<MetalType>(activeMetal);
  const [selectedCutterId, setSelectedCutterId] = useState<string>(db.dieCutters[0]?.id || '');
  const [transactionType, setTransactionType] = useState<TransactionType>('DEBIT');
  const [itemName, setItemName] = useState(db.masterItems[0]?.name || '');
  const [weightInput, setWeightInput] = useState('');
  const [amountRupeesInput, setAmountRupeesInput] = useState('');
  const [recordDate, setRecordDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Quick add new die cutter inline controls (Debit mode only)
  const [isAddingCutter, setIsAddingCutter] = useState(false);
  const [newCutterName, setNewCutterName] = useState('');
  const [cutterError, setCutterError] = useState<string | null>(null);

  // Pending (unreceived) Issued IDs strictly segregated by activeMetal
  const pendingIssuedRecords = useMemo(
    () => getPendingIssuedDieCuttingRecords(db.dieCuttingRecords, activeMetal),
    [db.dieCuttingRecords, activeMetal],
  );
  const [selectedIssuedId, setSelectedIssuedId] = useState<string>(
    pendingIssuedRecords[0]?.transactionId || '',
  );

  // Keep selected cutter synchronized if dieCutters changes (e.g. after restore)
  useEffect(() => {
    if (
      db.dieCutters.length > 0 &&
      !db.dieCutters.some((c) => c.id === selectedCutterId)
    ) {
      setSelectedCutterId(db.dieCutters[0].id);
    }
  }, [db.dieCutters, selectedCutterId]);

  // Keep selected issued ID synchronized whenever pending issued items or activeMetal change
  useEffect(() => {
    if (pendingIssuedRecords.length === 0) {
      if (selectedIssuedId !== '') {
        setSelectedIssuedId('');
      }
      return;
    }
    if (!pendingIssuedRecords.some((r) => r.transactionId === selectedIssuedId)) {
      setSelectedIssuedId(pendingIssuedRecords[0].transactionId);
    }
  }, [pendingIssuedRecords, selectedIssuedId]);

  const selectedIssuedRecord = useMemo(
    () => pendingIssuedRecords.find((r) => r.transactionId === selectedIssuedId) || null,
    [pendingIssuedRecords, selectedIssuedId],
  );

  const previewId = useMemo(
    () =>
      generateDateTimeId(
        'DIE',
        new Date(),
        db.dieCuttingRecords.map((r) => r.transactionId),
      ),
    [db.dieCuttingRecords],
  );

  const selectedCutter = useMemo(
    () => db.dieCutters.find((c) => c.id === selectedCutterId) || null,
    [db.dieCutters, selectedCutterId],
  );

  const liveReceiveDiff = useMemo(() => {
    if (transactionType !== 'CREDIT' || !selectedIssuedRecord) return null;
    const recv = parseWeightInput(weightInput);
    if (recv === null || recv <= 0) return null;
    return subtractWeights(selectedIssuedRecord.metalIssued, recv);
  }, [transactionType, selectedIssuedRecord, weightInput]);

  const { filtered, totals } = useMemo(
    () =>
      computeDieCuttingTotals(
        db.dieCuttingRecords,
        activeMetal,
        startDate,
        endDate,
        filterCutterName || undefined,
      ),
    [db.dieCuttingRecords, activeMetal, startDate, endDate, filterCutterName],
  );

  const handleSaveNewCutter = () => {
    const res = onAddDieCutter(newCutterName);
    if (res.error) {
      setCutterError(res.error);
      return;
    }
    if (res.cutter) {
      setSelectedCutterId(res.cutter.id);
    }
    setNewCutterName('');
    setCutterError(null);
    setIsAddingCutter(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (transactionType === 'DEBIT') {
      if (!selectedCutter) {
        setFormError("Select a Die Cutter's Name from the dropdown (or add one first).");
        return;
      }
      if (!itemName) {
        setFormError('Select an Item Name.');
        return;
      }

      const parsedWeight = parseWeightInput(weightInput);
      if (parsedWeight === null || parsedWeight <= 0) {
        setFormError('Enter a valid Metal Issued weight (> 0, up to 3 decimals).');
        return;
      }

      const record: DieCuttingRecord = {
        transactionId: generateDateTimeId(
          'DIE',
          new Date(),
          db.dieCuttingRecords.map((r) => r.transactionId),
        ),
        status: 'PENDING',
        dieCutterId: selectedCutter.id,
        vendorName: selectedCutter.name,
        transactionType: 'DEBIT',
        metalType: formMetal,
        itemName,
        weight: parsedWeight,
        metalIssued: parsedWeight,
        metalReceived: 0,
        weightDifference: Number(parsedWeight.toFixed(3)),
        amountRupees: 0,
        notes: notes.trim(),
        recordDate,
        createdAt: new Date().toISOString(),
      };

      onAddDieCuttingRecord(record);
      onChangeMetal(record.metalType);
      setWeightInput('');
      setNotes('');
      setFormError(null);
      return;
    }

    // CREDIT (Receive): completes the selected PENDING issue in place (same transactionId, auto receive date & time)
    if (!selectedIssuedRecord) {
      setFormError(
        `No pending ${activeMetal === 'GOLD' ? 'Gold' : 'Silver'} issued item selected. Issue an item first.`,
      );
      return;
    }
    if (selectedIssuedRecord.status !== 'PENDING') {
      setFormError('This issued item has already been received.');
      return;
    }

    const parsedWeight = parseWeightInput(weightInput);
    if (parsedWeight === null || parsedWeight <= 0) {
      setFormError('Enter a valid Metal Received weight (> 0, up to 3 decimals).');
      return;
    }

    let parsedAmount = 0;
    const trimmedAmount = amountRupeesInput.trim();
    if (trimmedAmount !== '') {
      const val = parseRupeesInput(trimmedAmount);
      if (val === null || val < 0) {
        setFormError('Enter a valid Amount in Rupees (₹, up to 2 decimals).');
        return;
      }
      parsedAmount = val;
    }

    const completedRecord = completeDieCuttingIssue(selectedIssuedRecord, {
      metalReceived: parsedWeight,
      amountRupees: parsedAmount,
      receiveNotes: notes,
      receivedAt: new Date(),
    });

    onCompleteDieCuttingRecord(completedRecord);
    onChangeMetal(completedRecord.metalType);
    setWeightInput('');
    setAmountRupeesInput('');
    setNotes('');
    setFormError(null);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Segregated Debit (Issued) &amp; Credit (Received by Issued ID) Ledger with Charges (₹)
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Die Cutting
          </h1>
        </div>
        <MetalToggle
          value={activeMetal}
          onChange={(m) => {
            onChangeMetal(m);
            setFormMetal(m);
            setFormError(null);
          }}
          ariaLabel="Die cutting metal filter"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Pane: New Die Cutting Debit / Credit Entry Form */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-bold text-slate-950">Log Die Cutting Transaction</h2>
            <p data-testid="die-form-tx-id" className="font-mono-num text-xs text-slate-500 mt-0.5">
              {transactionType === 'DEBIT'
                ? `New Issue ID: ${previewId}`
                : selectedIssuedRecord
                  ? `Completing ID: ${selectedIssuedRecord.transactionId}`
                  : 'Select a pending issued ID to complete'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Transaction Type Option: Debit (Issued) vs. Credit (Received) */}
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Transaction Type
              </span>
              <div
                role="group"
                aria-label="Die cutting transaction type"
                className="grid grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  aria-pressed={transactionType === 'DEBIT'}
                  onClick={() => {
                    setTransactionType('DEBIT');
                    setAmountRupeesInput('');
                    setFormError(null);
                  }}
                  className={`min-h-[46px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    transactionType === 'DEBIT'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Debit (Issued)
                </button>
                <button
                  type="button"
                  aria-pressed={transactionType === 'CREDIT'}
                  onClick={() => {
                    setTransactionType('CREDIT');
                    setIsAddingCutter(false);
                    setFormError(null);
                  }}
                  className={`min-h-[46px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    transactionType === 'CREDIT'
                      ? 'bg-emerald-800 text-white border-emerald-800'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Credit (Received)
                </button>
              </div>
            </div>

            {transactionType === 'DEBIT' ? (
              <>
                {/* Die Cutter's Name Dropdown + Quick Add */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="die-cutter-select"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Die Cutter&apos;s Name
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingCutter((v) => !v);
                        setCutterError(null);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A5D0F] hover:text-[#734C0A]"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {isAddingCutter ? 'Cancel' : 'Add Die Cutter'}
                    </button>
                  </div>

                  <select
                    id="die-cutter-select"
                    value={selectedCutterId}
                    onChange={(e) => setSelectedCutterId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                  >
                    {db.dieCutters.length === 0 ? (
                      <option value="">No die cutters added yet</option>
                    ) : (
                      db.dieCutters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>

                  {isAddingCutter && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <label htmlFor="new-die-cutter-name" className="block text-xs font-medium text-slate-700">
                        New Die Cutter / Workshop Name
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="new-die-cutter-name"
                          type="text"
                          placeholder="e.g. Kundan Die Studio"
                          value={newCutterName}
                          onChange={(e) => setNewCutterName(e.target.value)}
                          className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleSaveNewCutter}
                          className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap"
                        >
                          Add
                        </button>
                      </div>
                      {cutterError && (
                        <p role="alert" className="text-xs font-medium text-red-700">
                          {cutterError}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Metal & Date */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1">Metal Name</span>
                    <MetalToggle
                      value={formMetal}
                      onChange={setFormMetal}
                      ariaLabel="Die cutting entry metal"
                      size="sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="die-date" className="block text-xs font-medium text-slate-700 mb-1">
                      Record Date
                    </label>
                    <input
                      id="die-date"
                      type="date"
                      value={recordDate}
                      onChange={(e) => setRecordDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-xs"
                    />
                  </div>
                </div>

                {/* Item Name */}
                <div>
                  <label htmlFor="die-item" className="block text-xs font-medium text-slate-700 mb-1">
                    Item / Ornament Category
                  </label>
                  <select
                    id="die-item"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    {db.masterItems.map((i) => (
                      <option key={i.id} value={i.name}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Metal Issued Weight */}
                <div>
                  <label htmlFor="die-weight" className="block text-xs font-medium text-slate-700 mb-1">
                    Metal Issued Weight (g)
                  </label>
                  <input
                    id="die-weight"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.000"
                    value={weightInput}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) {
                        setWeightInput(e.target.value);
                      }
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-sm focus:outline-none focus:border-slate-900"
                  />
                </div>
              </>
            ) : (
              /* CREDIT (RECEIVED): Strict Issued Item ID Dropdown + Read-Only Issued Details */
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="die-issued-id-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Issued Item ID (Pending {activeMetal === 'GOLD' ? 'Gold' : 'Silver'})
                  </label>
                  <select
                    id="die-issued-id-select"
                    value={selectedIssuedId}
                    onChange={(e) => {
                      setSelectedIssuedId(e.target.value);
                      setFormError(null);
                    }}
                    disabled={pendingIssuedRecords.length === 0}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white font-mono-num text-xs sm:text-sm font-medium text-slate-900 focus:outline-none focus:border-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    {pendingIssuedRecords.length === 0 ? (
                      <option value="">
                        No pending {activeMetal.toLowerCase()} issued IDs available
                      </option>
                    ) : (
                      pendingIssuedRecords.map((rec) => (
                        <option key={rec.transactionId} value={rec.transactionId}>
                          {rec.transactionId} — {rec.vendorName} · {rec.itemName} (
                          {formatWeight(rec.metalIssued)})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {!selectedIssuedRecord ? (
                  <div
                    data-testid="die-no-pending-issued"
                    className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950"
                  >
                    <p className="font-semibold">
                      No pending {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} issued items to receive
                    </p>
                    <p className="mt-1 text-amber-900/90">
                      Only items previously issued via <strong>Debit (Issued)</strong> can be
                      received. Issue an item first or switch the metal toggle above.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Read-Only Issued Item Details */}
                    <div
                      data-testid="die-issued-readonly-details"
                      aria-label="Issued item details read only"
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <Lock className="w-3.5 h-3.5 text-slate-500" />
                          Issued Item Details
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                          Read-Only
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        <div>
                          <dt className="text-[11px] text-slate-500">Transaction ID</dt>
                          <dd
                            data-testid="die-ro-id"
                            className="font-mono-num font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.transactionId}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Issued Date &amp; Time</dt>
                          <dd
                            data-testid="die-ro-date"
                            className="font-mono-num font-medium text-slate-800"
                          >
                            {formatDisplayDateTime(selectedIssuedRecord.createdAt)}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-[11px] text-slate-500">Die Cutter&apos;s Name</dt>
                          <dd
                            data-testid="die-ro-vendor"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.vendorName}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Metal</dt>
                          <dd
                            data-testid="die-ro-metal"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.metalType === 'GOLD' ? 'Gold' : 'Silver'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Item / Category</dt>
                          <dd
                            data-testid="die-ro-item"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.itemName}
                          </dd>
                        </div>
                        <div className="col-span-2 pt-1 border-t border-slate-200 flex items-center justify-between">
                          <dt className="text-[11px] font-medium text-slate-600">
                            Weight Issued (Locked)
                          </dt>
                          <dd
                            data-testid="die-ro-weight"
                            className="font-mono-num text-sm font-bold text-slate-950"
                          >
                            {formatWeight(selectedIssuedRecord.metalIssued)}
                          </dd>
                        </div>
                        {selectedIssuedRecord.notes && (
                          <div className="col-span-2">
                            <dt className="text-[11px] text-slate-500">Issue Notes</dt>
                            <dd
                              data-testid="die-ro-notes"
                              className="text-slate-700"
                            >
                              {selectedIssuedRecord.notes}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </div>

                    {/* Auto Receive Date & Time notice */}
                    <div
                      data-testid="die-auto-timestamp-notice"
                      className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900"
                    >
                      <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        Same ID{' '}
                        <strong className="font-mono-num">{selectedIssuedRecord.transactionId}</strong>{' '}
                        will be completed with <strong>auto-recorded receive date &amp; time</strong>.
                      </span>
                    </div>

                    {/* Metal Received Weight */}
                    <div>
                      <label
                        htmlFor="die-weight"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Metal Received (g)
                      </label>
                      <input
                        id="die-weight"
                        type="text"
                        inputMode="decimal"
                        required
                        placeholder="0.000"
                        value={weightInput}
                        onChange={(e) => {
                          if (isValidDecimalWeightInput(e.target.value)) {
                            setWeightInput(e.target.value);
                          }
                        }}
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-sm focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    {liveReceiveDiff !== null && (
                      <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-50/60 border border-emerald-200 text-xs">
                        <span className="text-slate-600">Weight Difference (Issued − Received)</span>
                        <span className="font-mono-num font-bold text-slate-950">
                          {formatWeight(liveReceiveDiff)}
                        </span>
                      </div>
                    )}

                    {/* Amount Given for Work in Rupees (₹) — ONLY shown in Received (CREDIT) section */}
                    <div
                      data-testid="die-received-amount-section"
                      className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-1.5"
                    >
                      <label
                        htmlFor="die-amount-rupees"
                        className="flex items-center gap-1.5 text-xs font-semibold text-amber-950"
                      >
                        <IndianRupee className="w-3.5 h-3.5 text-[#8A5D0F]" />
                        Amount Given for Work (₹ Rupees)
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono-num text-sm font-semibold text-slate-500">
                          ₹
                        </span>
                        <input
                          id="die-amount-rupees"
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={amountRupeesInput}
                          onChange={(e) => {
                            if (isValidRupeesInput(e.target.value)) {
                              setAmountRupeesInput(e.target.value);
                            }
                          }}
                          className="w-full min-h-[44px] pl-8 pr-3.5 rounded-xl border border-amber-300 bg-white font-mono-num text-sm font-semibold focus:outline-none focus:border-slate-900"
                        />
                      </div>
                      <p className="text-[11px] text-amber-900/80">
                        Recorded when receiving die-cut metal back from the die cutter.
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {(transactionType === 'DEBIT' || selectedIssuedRecord) && (
              <div>
                <label htmlFor="die-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  {transactionType === 'DEBIT'
                    ? 'Design / Die Notes (Optional)'
                    : 'Receive Notes (Optional)'}
                </label>
                <input
                  id="die-notes"
                  type="text"
                  placeholder={
                    transactionType === 'DEBIT'
                      ? 'e.g. 22K strip issued for peacock motif die'
                      : 'e.g. Stamped blanks received, labour paid'
                  }
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            )}

            {formError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {formError}
              </p>
            )}

            <button
              type="submit"
              data-testid="save-die-cutting-btn"
              disabled={transactionType === 'CREDIT' && !selectedIssuedRecord}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              {transactionType === 'DEBIT'
                ? 'Save Debit (Issued)'
                : 'Complete Pending Issue (Receive)'}
            </button>
          </form>
        </section>

        {/* Right Pane: Filtered Die Cutting Ledger & Totals */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-2 bg-slate-50">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="die-filter-cutter" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Die Cutter
                </label>
                <select
                  id="die-filter-cutter"
                  value={filterCutterName}
                  onChange={(e) => setFilterCutterName(e.target.value)}
                  className="max-w-[155px] min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900 truncate"
                >
                  <option value="">All Die Cutters</option>
                  {db.dieCutters.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="die-filter-start" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Start Date
                </label>
                <input
                  id="die-filter-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white font-mono-num text-xs"
                />
              </div>
              <div>
                <label htmlFor="die-filter-end" className="block text-[11px] font-medium text-slate-600 mb-1">
                  End Date
                </label>
                <input
                  id="die-filter-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white font-mono-num text-xs"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                onPrint({
                  kind: 'DIE_CUTTING_REPORT',
                  metalType: activeMetal,
                  startDate,
                  endDate,
                })
              }
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Print Report
            </button>
          </div>

          {/* Segregated 4-Column Totals Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white">
            <div className="p-4">
              <p className="text-xs text-slate-500">Debit (Issued)</p>
              <p
                data-testid="die-total-issued"
                className="mt-1 text-base font-bold font-mono-num text-slate-950"
              >
                {formatWeight(totals.totalIssued)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">Credit (Received)</p>
              <p
                data-testid="die-total-received"
                className="mt-1 text-base font-bold font-mono-num text-emerald-800"
              >
                {formatWeight(totals.totalReceived)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">Balance / Diff</p>
              <p
                data-testid="die-total-diff"
                className="mt-1 text-base font-bold font-mono-num text-amber-800"
              >
                {formatWeight(totals.totalDifference)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">Amount Paid (₹)</p>
              <p
                data-testid="die-total-rupees"
                className="mt-1 text-base font-bold font-mono-num text-slate-950"
              >
                {formatRupees(totals.totalAmountRupees)}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto" data-testid="die-table-scroll">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 pl-4 pr-2">Die Cutter, Item &amp; Date</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">Debit (g)</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">Credit (g)</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">Amount (₹)</th>
                  <th className="py-2.5 pl-1 pr-3 text-right w-9">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm" data-testid="die-cutting-table-body">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                      No {activeMetal.toLowerCase()} die cutting transactions in this date range.
                    </td>
                  </tr>
                ) : (
                  filtered.map((rec) => {
                    const isCompleted = rec.status === 'COMPLETED';
                    return (
                      <tr
                        key={rec.transactionId}
                        data-testid={`die-row-${rec.transactionId}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="py-2.5 pl-4 pr-2 align-top">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 text-xs sm:text-sm leading-tight">
                              {rec.vendorName}
                            </span>
                            <span
                              data-testid={`die-status-${rec.transactionId}`}
                              className={`text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded ${
                                isCompleted
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {isCompleted ? 'COMPLETED' : 'PENDING'}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">
                            {rec.itemName} ·{' '}
                            <span className="font-mono-num text-[11px] text-slate-500">
                              {rec.transactionId}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10px] font-mono-num text-slate-500 space-y-0.5">
                            <div>Issued: {formatCompactDateTime(rec.createdAt)}</div>
                            {isCompleted && rec.receivedAt && (
                              <div
                                data-testid={`die-received-at-${rec.transactionId}`}
                                className="text-emerald-700 font-medium"
                              >
                                Recv: {formatCompactDateTime(rec.receivedAt)}
                              </div>
                            )}
                          </div>
                          {(rec.notes || rec.receiveNotes) && (
                            <div className="mt-0.5 text-[10px] text-slate-500 truncate max-w-[260px]">
                              {[rec.notes, rec.receiveNotes].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-xs sm:text-sm text-slate-900 whitespace-nowrap align-top">
                          {rec.metalIssued > 0 ? formatWeight(rec.metalIssued, false) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-xs sm:text-sm text-emerald-800 font-medium whitespace-nowrap align-top">
                          {isCompleted ? formatWeight(rec.metalReceived, false) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono-num text-xs sm:text-sm font-semibold text-slate-950 whitespace-nowrap align-top">
                          {isCompleted ? formatRupees(rec.amountRupees) : '—'}
                        </td>
                        <td className="py-2.5 pl-1 pr-3 text-right align-top">
                          <button
                            type="button"
                            aria-label={`Delete die cutting record ${rec.transactionId}`}
                            onClick={() => onDeleteDieCuttingRecord(rec.transactionId)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
