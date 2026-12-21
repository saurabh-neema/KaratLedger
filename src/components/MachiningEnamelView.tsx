import { useEffect, useMemo, useState } from 'react';
import { Building2, Clock, Lock, Plus, Printer, Trash2 } from 'lucide-react';
import type {
  DatabaseState,
  MachiningRecord,
  MachiningShop,
  MetalType,
  PrintReportRequest,
  TransactionType,
} from '../types/models';
import {
  completeMachiningIssue,
  computeMachiningTotals,
  getPendingIssuedMachiningRecords,
} from '../lib/ledger';
import {
  calculateMachiningReceiptSummary,
  formatCompactDateTime,
  formatDisplayDateTime,
  formatWeight,
  generateDateTimeId,
  getTodayIsoDate,
  isValidDecimalWeightInput,
  parseWeightInput,
  subtractWeights,
  toMilligrams,
} from '../lib/precision';
import { MetalToggle } from './MetalToggle';

interface MachiningEnamelViewProps {
  db: DatabaseState;
  activeMetal: MetalType;
  onChangeMetal: (metal: MetalType) => void;
  onAddMachiningShop: (name: string) => { shop?: MachiningShop; error?: string };
  onAddMachiningRecord: (record: MachiningRecord) => void;
  onCompleteMachiningRecord: (record: MachiningRecord) => void;
  onDeleteMachiningRecord: (transactionId: string) => void;
  onPrint: (req: PrintReportRequest) => void;
}

export function MachiningEnamelView({
  db,
  activeMetal,
  onChangeMetal,
  onAddMachiningShop,
  onAddMachiningRecord,
  onCompleteMachiningRecord,
  onDeleteMachiningRecord,
  onPrint,
}: MachiningEnamelViewProps) {
  const today = getTodayIsoDate();
  const monthStart = `${today.slice(0, 8)}01`;

  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [filterShopName, setFilterShopName] = useState<string>('');

  // Form state
  const [formMetal, setFormMetal] = useState<MetalType>(activeMetal);
  const [selectedShopId, setSelectedShopId] = useState<string>(db.machiningShops[0]?.id || '');
  const [transactionType, setTransactionType] = useState<TransactionType>('DEBIT');
  const [itemName, setItemName] = useState(db.masterItems[0]?.name || '');

  const metalCaratages = useMemo(
    () => db.masterCaratages.filter((c) => c.metalType === formMetal),
    [db.masterCaratages, formMetal],
  );
  const [carat, setCarat] = useState(metalCaratages[0]?.name || '');

  // Issue (DEBIT) input — weight + carat only
  const [weightIssuedInput, setWeightIssuedInput] = useState('');

  // Receive (CREDIT) inputs — linked strictly to a pending issued ID
  const [enamelWeightInput, setEnamelWeightInput] = useState('');
  const [totalReceivedInput, setTotalReceivedInput] = useState('');
  const [wastageInput, setWastageInput] = useState('');
  const [dustInput, setDustInput] = useState('');

  const [recordDate, setRecordDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Quick-add machining shop inline controls (Debit mode only)
  const [isAddingShop, setIsAddingShop] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [shopError, setShopError] = useState<string | null>(null);

  // Pending (unreceived) Issued IDs strictly segregated by activeMetal
  const pendingIssuedRecords = useMemo(
    () => getPendingIssuedMachiningRecords(db.machiningRecords, activeMetal),
    [db.machiningRecords, activeMetal],
  );
  const [selectedIssuedId, setSelectedIssuedId] = useState<string>(
    pendingIssuedRecords[0]?.transactionId || '',
  );

  // Synchronize selected shop when shops list changes (e.g. after restore)
  useEffect(() => {
    if (
      db.machiningShops.length > 0 &&
      !db.machiningShops.some((s) => s.id === selectedShopId)
    ) {
      setSelectedShopId(db.machiningShops[0].id);
    }
  }, [db.machiningShops, selectedShopId]);

  // Synchronize caratage list strictly to formMetal
  useEffect(() => {
    if (metalCaratages.length > 0 && !metalCaratages.some((c) => c.name === carat)) {
      setCarat(metalCaratages[0].name);
    }
  }, [metalCaratages, carat]);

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
        'MCH',
        new Date(),
        db.machiningRecords.map((r) => r.transactionId),
      ),
    [db.machiningRecords],
  );

  const selectedShop = useMemo(
    () => db.machiningShops.find((s) => s.id === selectedShopId) || null,
    [db.machiningShops, selectedShopId],
  );

  const liveReceiptSummary = useMemo(() => {
    if (transactionType !== 'CREDIT') return null;
    const totalRecv = parseWeightInput(totalReceivedInput);
    if (totalRecv === null || totalRecv <= 0) return null;
    const enamel = enamelWeightInput.trim() === '' ? 0 : (parseWeightInput(enamelWeightInput) ?? 0);
    const wastage = wastageInput.trim() === '' ? 0 : (parseWeightInput(wastageInput) ?? 0);
    const dust = dustInput.trim() === '' ? 0 : (parseWeightInput(dustInput) ?? 0);
    const summary = calculateMachiningReceiptSummary(enamel, totalRecv, wastage, dust);
    const variance = selectedIssuedRecord
      ? subtractWeights(selectedIssuedRecord.weightIssued, summary.metalAccounted)
      : null;
    return { ...summary, variance };
  }, [
    transactionType,
    enamelWeightInput,
    totalReceivedInput,
    wastageInput,
    dustInput,
    selectedIssuedRecord,
  ]);

  const { filtered, totals } = useMemo(
    () =>
      computeMachiningTotals(
        db.machiningRecords,
        activeMetal,
        startDate,
        endDate,
        filterShopName || undefined,
      ),
    [db.machiningRecords, activeMetal, startDate, endDate, filterShopName],
  );

  const handleSaveNewShop = () => {
    const res = onAddMachiningShop(newShopName);
    if (res.error) {
      setShopError(res.error);
      return;
    }
    if (res.shop) {
      setSelectedShopId(res.shop.id);
    }
    setNewShopName('');
    setShopError(null);
    setIsAddingShop(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (transactionType === 'DEBIT') {
      if (!selectedShop) {
        setFormError('Select a Machining Shop Name from the dropdown (or add one first).');
        return;
      }
      if (!itemName) {
        setFormError('Select an Item Name.');
        return;
      }
      if (!carat) {
        setFormError(`Select a ${formMetal === 'GOLD' ? 'Gold' : 'Silver'} Carat / Purity.`);
        return;
      }

      const issued = parseWeightInput(weightIssuedInput);
      if (issued === null || issued <= 0) {
        setFormError('Enter a valid Weight Issued (> 0, up to 3 decimal places).');
        return;
      }

      const record: MachiningRecord = {
        transactionId: generateDateTimeId(
          'MCH',
          new Date(),
          db.machiningRecords.map((r) => r.transactionId),
        ),
        status: 'PENDING',
        shopId: selectedShop.id,
        shopName: selectedShop.name,
        transactionType: 'DEBIT',
        metalType: formMetal,
        itemName,
        carat,
        weightIssued: issued,
        enamelWeight: 0,
        totalWeightReceived: 0,
        wastageWeight: 0,
        dustWeight: 0,
        notes: notes.trim(),
        recordDate,
        createdAt: new Date().toISOString(),
      };

      onAddMachiningRecord(record);
      onChangeMetal(record.metalType);
      setWeightIssuedInput('');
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

    const totalReceived = parseWeightInput(totalReceivedInput);
    if (totalReceived === null || totalReceived <= 0) {
      setFormError('Enter a valid Total Weight Received (> 0, up to 3 decimal places).');
      return;
    }

    const enamelWeight =
      enamelWeightInput.trim() === '' ? 0 : parseWeightInput(enamelWeightInput);
    if (enamelWeight === null || enamelWeight < 0) {
      setFormError('Enter a valid Enamel Weight (>= 0, up to 3 decimal places).');
      return;
    }
    if (toMilligrams(enamelWeight) > toMilligrams(totalReceived)) {
      setFormError('Enamel Weight cannot exceed Total Weight Received.');
      return;
    }

    const wastageWeight = wastageInput.trim() === '' ? 0 : parseWeightInput(wastageInput);
    if (wastageWeight === null || wastageWeight < 0) {
      setFormError('Enter a valid Wastage weight (>= 0, up to 3 decimal places).');
      return;
    }

    const dustWeight = dustInput.trim() === '' ? 0 : parseWeightInput(dustInput);
    if (dustWeight === null || dustWeight < 0) {
      setFormError('Enter a valid Dust Returned weight (>= 0, up to 3 decimal places).');
      return;
    }

    const completedRecord = completeMachiningIssue(selectedIssuedRecord, {
      enamelWeight,
      totalWeightReceived: totalReceived,
      wastageWeight,
      dustWeight,
      receiveNotes: notes,
      receivedAt: new Date(),
    });

    onCompleteMachiningRecord(completedRecord);
    onChangeMetal(completedRecord.metalType);
    setEnamelWeightInput('');
    setTotalReceivedInput('');
    setWastageInput('');
    setDustInput('');
    setNotes('');
    setFormError(null);
  };

  const pendingMg = toMilligrams(totals.pendingMetalBalance);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Combined Shop Issue (Weight &amp; Carat) &amp; Receive by Issued ID (Enamel, Total Received, Wastage &amp; Dust)
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Machining &amp; Enamel
          </h1>
        </div>
        <MetalToggle
          value={activeMetal}
          onChange={(m) => {
            onChangeMetal(m);
            setFormMetal(m);
            setFormError(null);
          }}
          ariaLabel="Machining and enamel metal filter"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Pane: Combined Issue / Receive Form */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-bold text-slate-950">Log Machining &amp; Enamel</h2>
            <p data-testid="mach-form-tx-id" className="font-mono-num text-xs text-slate-500 mt-0.5">
              {transactionType === 'DEBIT'
                ? `New Issue ID: ${previewId}`
                : selectedIssuedRecord
                  ? `Completing ID: ${selectedIssuedRecord.transactionId}`
                  : 'Select a pending issued ID to complete'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Transaction Type: Issue Item (Debit) vs Receive Item (Credit) */}
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Transaction Type
              </span>
              <div
                role="group"
                aria-label="Machining transaction type"
                className="grid grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  aria-pressed={transactionType === 'DEBIT'}
                  onClick={() => {
                    setTransactionType('DEBIT');
                    setFormError(null);
                  }}
                  className={`min-h-[46px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    transactionType === 'DEBIT'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Issue Item (Debit)
                </button>
                <button
                  type="button"
                  aria-pressed={transactionType === 'CREDIT'}
                  onClick={() => {
                    setTransactionType('CREDIT');
                    setIsAddingShop(false);
                    setFormError(null);
                  }}
                  className={`min-h-[46px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    transactionType === 'CREDIT'
                      ? 'bg-emerald-800 text-white border-emerald-800'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Receive Item (Credit)
                </button>
              </div>
            </div>

            {transactionType === 'DEBIT' ? (
              <>
                {/* Machining Shop Name Dropdown + Inline Add */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mach-shop-select"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Machining Shop Name
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingShop((v) => !v);
                        setShopError(null);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A5D0F] hover:text-[#734C0A]"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      {isAddingShop ? 'Cancel' : 'Add Shop'}
                    </button>
                  </div>

                  <select
                    id="mach-shop-select"
                    value={selectedShopId}
                    onChange={(e) => setSelectedShopId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                  >
                    {db.machiningShops.length === 0 ? (
                      <option value="">No machining shops added yet</option>
                    ) : (
                      db.machiningShops.map((shop) => (
                        <option key={shop.id} value={shop.id}>
                          {shop.name}
                        </option>
                      ))
                    )}
                  </select>

                  {isAddingShop && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <label htmlFor="new-mach-shop-name" className="block text-xs font-medium text-slate-700">
                        New Machining / Meena Shop Name
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="new-mach-shop-name"
                          type="text"
                          placeholder="e.g. Meena Precision Hub"
                          value={newShopName}
                          onChange={(e) => setNewShopName(e.target.value)}
                          className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleSaveNewShop}
                          className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap"
                        >
                          Add
                        </button>
                      </div>
                      {shopError && (
                        <p role="alert" className="text-xs font-medium text-red-700">
                          {shopError}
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
                      ariaLabel="Machining entry metal"
                      size="sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="mach-date" className="block text-xs font-medium text-slate-700 mb-1">
                      Record Date
                    </label>
                    <input
                      id="mach-date"
                      type="date"
                      value={recordDate}
                      onChange={(e) => setRecordDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-xs"
                    />
                  </div>
                </div>

                {/* Item Name & Carat / Purity */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mach-item" className="block text-xs font-medium text-slate-700 mb-1">
                      Item Name
                    </label>
                    <select
                      id="mach-item"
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

                  <div>
                    <label htmlFor="mach-carat" className="block text-xs font-medium text-slate-700 mb-1">
                      Carat / Purity
                    </label>
                    <select
                      id="mach-carat"
                      value={carat}
                      onChange={(e) => setCarat(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                    >
                      {metalCaratages.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* ISSUE (DEBIT): Weight & Carat ONLY */}
                <div data-testid="mach-issue-section">
                  <label
                    htmlFor="mach-weight-issued"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Weight Issued (g)
                  </label>
                  <input
                    id="mach-weight-issued"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.000"
                    value={weightIssuedInput}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) {
                        setWeightIssuedInput(e.target.value);
                      }
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-sm focus:outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Issue item to shop with weight and carat only.
                  </p>
                </div>
              </>
            ) : (
              /* RECEIVE (CREDIT): Strict Issued Item ID Dropdown + Read-Only Issued Details + Receive Inputs */
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="mach-issued-id-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Issued Item ID (Pending {activeMetal === 'GOLD' ? 'Gold' : 'Silver'})
                  </label>
                  <select
                    id="mach-issued-id-select"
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
                          {rec.transactionId} — {rec.shopName} · {rec.itemName} · {rec.carat} (
                          {formatWeight(rec.weightIssued)})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {!selectedIssuedRecord ? (
                  <div
                    data-testid="mach-no-pending-issued"
                    className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950"
                  >
                    <p className="font-semibold">
                      No pending {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} issued items to receive
                    </p>
                    <p className="mt-1 text-amber-900/90">
                      Only items previously issued via <strong>Issue Item (Debit)</strong> can be
                      received. Issue an item first or switch the metal toggle above.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Read-Only Issued Item Details */}
                    <div
                      data-testid="mach-issued-readonly-details"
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
                            data-testid="mach-ro-id"
                            className="font-mono-num font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.transactionId}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Issued Date &amp; Time</dt>
                          <dd
                            data-testid="mach-ro-date"
                            className="font-mono-num font-medium text-slate-800"
                          >
                            {formatDisplayDateTime(selectedIssuedRecord.createdAt)}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-[11px] text-slate-500">Machining Shop</dt>
                          <dd
                            data-testid="mach-ro-shop"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.shopName}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Metal &amp; Item</dt>
                          <dd
                            data-testid="mach-ro-item"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.metalType === 'GOLD' ? 'Gold' : 'Silver'} ·{' '}
                            {selectedIssuedRecord.itemName}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Carat / Purity</dt>
                          <dd
                            data-testid="mach-ro-carat"
                            className="font-semibold text-slate-900"
                          >
                            {selectedIssuedRecord.carat}
                          </dd>
                        </div>
                        <div className="col-span-2 pt-1 border-t border-slate-200 flex items-center justify-between">
                          <dt className="text-[11px] font-medium text-slate-600">
                            Weight Issued (Locked)
                          </dt>
                          <dd
                            data-testid="mach-ro-weight"
                            className="font-mono-num text-sm font-bold text-slate-950"
                          >
                            {formatWeight(selectedIssuedRecord.weightIssued)}
                          </dd>
                        </div>
                        {selectedIssuedRecord.notes && (
                          <div className="col-span-2">
                            <dt className="text-[11px] text-slate-500">Issue Notes</dt>
                            <dd data-testid="mach-ro-notes" className="text-slate-700">
                              {selectedIssuedRecord.notes}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </div>

                    {/* Auto Receive Date & Time notice */}
                    <div
                      data-testid="mach-auto-timestamp-notice"
                      className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900"
                    >
                      <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        Same ID{' '}
                        <strong className="font-mono-num">{selectedIssuedRecord.transactionId}</strong>{' '}
                        will be completed with <strong>auto-recorded receive date &amp; time</strong>.
                      </span>
                    </div>

                    {/* Receive Details: Enamel Weight, Total Weight Received, Wastage & Dust Returned */}
                    <div
                      data-testid="mach-receive-section"
                      className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3"
                    >
                      <p className="text-xs font-semibold text-emerald-950">
                        Receive Details (Enamel, Total Received, Wastage &amp; Dust)
                      </p>
                      <div className="grid grid-cols-2 gap-3 items-end">
                        <div>
                          <label
                            htmlFor="mach-enamel-weight"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Enamel Weight (g)
                          </label>
                          <input
                            id="mach-enamel-weight"
                            type="text"
                            inputMode="decimal"
                            placeholder="0.000"
                            value={enamelWeightInput}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setEnamelWeightInput(e.target.value);
                              }
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="mach-total-received"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Total Weight Received (g)
                          </label>
                          <input
                            id="mach-total-received"
                            type="text"
                            inputMode="decimal"
                            required
                            placeholder="0.000"
                            value={totalReceivedInput}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setTotalReceivedInput(e.target.value);
                              }
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>

                      {/* Segregated Wastage (Shop Charge) vs. Dust Returned (Received Back Carat-Wise) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 space-y-1">
                          <label
                            htmlFor="mach-wastage"
                            className="block text-xs font-semibold text-amber-950"
                          >
                            Wastage — Charge (g)
                          </label>
                          <input
                            id="mach-wastage"
                            type="text"
                            inputMode="decimal"
                            placeholder="0.000"
                            value={wastageInput}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setWastageInput(e.target.value);
                              }
                            }}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-amber-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                          />
                          <p className="text-[10px] text-amber-900/80">
                            Machining shop charge (not dust)
                          </p>
                        </div>

                        <div className="rounded-xl border border-emerald-200 bg-white p-2.5 space-y-1">
                          <label
                            htmlFor="mach-dust"
                            className="block text-xs font-semibold text-emerald-950"
                          >
                            Dust Returned — Back (g)
                          </label>
                          <input
                            id="mach-dust"
                            type="text"
                            inputMode="decimal"
                            placeholder="0.000"
                            value={dustInput}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setDustInput(e.target.value);
                              }
                            }}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-emerald-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                          />
                          <p className="text-[10px] text-emerald-800 font-medium truncate">
                            Saved under {selectedIssuedRecord.carat}
                          </p>
                        </div>
                      </div>

                      {liveReceiptSummary && (
                        <div
                          data-testid="mach-live-receipt"
                          className="rounded-lg bg-white border border-emerald-200 px-3 py-2 grid grid-cols-3 gap-2 text-xs"
                        >
                          <div>
                            <p className="text-[11px] text-slate-500">Net Metal</p>
                            <p
                              data-testid="mach-live-net-metal"
                              className="font-mono-num font-bold text-slate-950"
                            >
                              {formatWeight(liveReceiptSummary.netMetalReceived)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-slate-500">Accounted</p>
                            <p
                              data-testid="mach-live-accounted"
                              className="font-mono-num font-bold text-emerald-800"
                            >
                              {formatWeight(liveReceiptSummary.metalAccounted)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[11px] text-slate-500">Variance</p>
                            <p
                              data-testid="mach-live-variance"
                              className={`font-mono-num font-bold ${
                                liveReceiptSummary.variance === 0
                                  ? 'text-emerald-800'
                                  : 'text-amber-800'
                              }`}
                            >
                              {liveReceiptSummary.variance !== null
                                ? formatWeight(liveReceiptSummary.variance)
                                : '—'}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {(transactionType === 'DEBIT' || selectedIssuedRecord) && (
              <div>
                <label htmlFor="mach-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  {transactionType === 'DEBIT'
                    ? 'Process / Meena Notes (Optional)'
                    : 'Receive Notes (Optional)'}
                </label>
                <input
                  id="mach-notes"
                  type="text"
                  placeholder={
                    transactionType === 'DEBIT'
                      ? 'e.g. CNC faceting & crimson Jaipur meena'
                      : 'e.g. Enameled piece & polishing dust returned'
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
              data-testid="save-machining-btn"
              disabled={transactionType === 'CREDIT' && !selectedIssuedRecord}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              {transactionType === 'DEBIT'
                ? 'Save Issue (Debit)'
                : 'Complete Pending Issue (Receive)'}
            </button>
          </form>
        </section>

        {/* Right Pane: Filtered Machining & Enamel Ledger & Totals */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-2 bg-slate-50">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label
                  htmlFor="mach-filter-shop"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Machining Shop
                </label>
                <select
                  id="mach-filter-shop"
                  value={filterShopName}
                  onChange={(e) => setFilterShopName(e.target.value)}
                  className="max-w-[160px] min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900 truncate"
                >
                  <option value="">All Shops</option>
                  {db.machiningShops.map((shop) => (
                    <option key={shop.id} value={shop.name}>
                      {shop.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="mach-filter-start"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Start Date
                </label>
                <input
                  id="mach-filter-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white font-mono-num text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="mach-filter-end"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  End Date
                </label>
                <input
                  id="mach-filter-end"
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
                  kind: 'MACHINING_REPORT',
                  metalType: activeMetal,
                  startDate,
                  endDate,
                  shopName: filterShopName || undefined,
                })
              }
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Print Report
            </button>
          </div>

          {/* Segregated 5-Column Summary Totals — Wastage (Charge) & Dust (Back) kept strictly separate */}
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white">
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Issued (Debit)</p>
              <p
                data-testid="mach-total-issued"
                className="mt-1 text-sm sm:text-base font-bold font-mono-num text-slate-950"
              >
                {formatWeight(totals.totalIssued)}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Total Recv</p>
              <p
                data-testid="mach-total-received"
                className="mt-1 text-sm sm:text-base font-bold font-mono-num text-emerald-800"
              >
                {formatWeight(totals.totalWeightReceived)}
              </p>
              <p className="text-[10px] font-mono-num text-slate-500 mt-0.5">
                Enm {formatWeight(totals.totalEnamelWeight, false)} · Net{' '}
                {formatWeight(totals.totalNetMetalReceived, false)}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Wastage (Charge)</p>
              <p
                data-testid="mach-total-wastage"
                className="mt-1 text-sm sm:text-base font-bold font-mono-num text-amber-800"
              >
                {formatWeight(totals.totalWastage)}
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">Shop charge</p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Dust Returned</p>
              <p
                data-testid="mach-total-dust"
                className="mt-1 text-sm sm:text-base font-bold font-mono-num text-teal-800"
              >
                {formatWeight(totals.totalDust)}
              </p>
              <p className="text-[10px] text-teal-700 mt-0.5">Metal back</p>
            </div>
            <div className="p-3.5 col-span-2 sm:col-span-1">
              <p className="text-[11px] text-slate-500">Pending Metal</p>
              <p
                data-testid="mach-pending-balance"
                className={`mt-1 text-sm sm:text-base font-bold font-mono-num ${
                  pendingMg === 0
                    ? 'text-emerald-800'
                    : pendingMg > 0
                      ? 'text-amber-800'
                      : 'text-slate-800'
                }`}
              >
                {formatWeight(totals.pendingMetalBalance)}
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">
                {pendingMg === 0 ? 'Balanced' : pendingMg > 0 ? 'With shop' : 'Excess recv'}
              </p>
            </div>
          </div>

          {/* Dedicated Carat-Wise Dust Returned Register (Strictly Segregated by Active Metal) */}
          <div
            data-testid="mach-dust-by-carat"
            className="px-4 py-3 border-b border-slate-200 bg-teal-50/40 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Dust Returned — Carat-Wise Record ({activeMetal === 'GOLD' ? 'Gold' : 'Silver'})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Physical metal dust received back by purity · segregated from wastage charges
                </p>
              </div>
              <span
                data-testid="mach-dust-carat-total"
                className="font-mono-num text-xs font-bold text-teal-900 bg-white border border-teal-200 px-2.5 py-1 rounded-lg"
              >
                Total {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} Dust: {formatWeight(totals.totalDust)}
              </span>
            </div>

            {totals.dustByCarat.length === 0 ? (
              <p className="text-xs text-slate-500">
                No {activeMetal.toLowerCase()} dust returned in this filter range yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {totals.dustByCarat.map((bucket) => (
                  <div
                    key={bucket.carat}
                    data-testid={`mach-dust-carat-${bucket.carat}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-teal-200/80"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {bucket.carat}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {bucket.receiptCount} {bucket.receiptCount === 1 ? 'receipt' : 'receipts'}
                      </p>
                    </div>
                    <span className="font-mono-num text-xs sm:text-sm font-bold text-teal-800 whitespace-nowrap">
                      {formatWeight(bucket.totalDust)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-x-auto" data-testid="machining-table-scroll">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 pl-3.5 pr-1.5">Shop, Item &amp; Date</th>
                  <th className="py-2.5 px-1.5 text-right whitespace-nowrap">Issued</th>
                  <th className="py-2.5 px-1.5 text-right whitespace-nowrap">Enamel</th>
                  <th className="py-2.5 px-1.5 text-right whitespace-nowrap">Total Recv</th>
                  <th className="py-2.5 px-1.5 text-right whitespace-nowrap">Wastage (Chg)</th>
                  <th className="py-2.5 px-1.5 text-right whitespace-nowrap">Dust (Back)</th>
                  <th className="py-2.5 pl-1 pr-2.5 text-right w-8">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody
                className="divide-y divide-slate-100 text-xs sm:text-sm"
                data-testid="machining-table-body"
              >
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                      No {activeMetal.toLowerCase()} machining &amp; enamel entries in this range.
                    </td>
                  </tr>
                ) : (
                  filtered.map((rec) => {
                    const isCompleted = rec.status === 'COMPLETED';
                    const receiptSummary = isCompleted
                      ? calculateMachiningReceiptSummary(
                          rec.enamelWeight,
                          rec.totalWeightReceived,
                          rec.wastageWeight,
                          rec.dustWeight,
                        )
                      : null;

                    return (
                      <tr
                        key={rec.transactionId}
                        data-testid={`mach-row-${rec.transactionId}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="py-2.5 pl-3.5 pr-1.5 align-top">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 text-xs leading-tight">
                              {rec.shopName}
                            </span>
                            <span
                              data-testid={`mach-status-${rec.transactionId}`}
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
                            {rec.itemName} · <span className="font-medium text-slate-800">{rec.carat}</span>
                          </div>
                          <div className="mt-0.5 text-[10px] font-mono-num text-slate-500 space-y-0.5">
                            <div>{rec.transactionId}</div>
                            <div>Issued: {formatCompactDateTime(rec.createdAt)}</div>
                            {isCompleted && rec.receivedAt && (
                              <div
                                data-testid={`mach-received-at-${rec.transactionId}`}
                                className="text-emerald-700 font-medium"
                              >
                                Recv: {formatCompactDateTime(rec.receivedAt)}
                              </div>
                            )}
                          </div>
                          {(rec.notes || rec.receiveNotes) && (
                            <div className="mt-0.5 text-[10px] text-slate-500 truncate max-w-[205px]">
                              {[rec.notes, rec.receiveNotes].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono-num text-xs text-slate-900 font-medium whitespace-nowrap align-top">
                          {rec.weightIssued > 0 ? formatWeight(rec.weightIssued, false) : '—'}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono-num text-xs text-slate-700 whitespace-nowrap align-top">
                          {isCompleted ? formatWeight(rec.enamelWeight, false) : '—'}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono-num whitespace-nowrap align-top">
                          {isCompleted ? (
                            <div>
                              <div className="text-xs font-semibold text-emerald-800">
                                {formatWeight(rec.totalWeightReceived, false)}
                              </div>
                              {receiptSummary && (
                                <div className="text-[10px] text-slate-500">
                                  Net {formatWeight(receiptSummary.netMetalReceived, false)}
                                </div>
                              )}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td
                          data-testid={`mach-wastage-cell-${rec.transactionId}`}
                          className="py-2.5 px-1.5 text-right font-mono-num text-xs font-medium text-amber-800 whitespace-nowrap align-top"
                        >
                          {isCompleted ? formatWeight(rec.wastageWeight, false) : '—'}
                        </td>
                        <td
                          data-testid={`mach-dust-cell-${rec.transactionId}`}
                          className="py-2.5 px-1.5 text-right font-mono-num text-xs font-semibold text-teal-800 whitespace-nowrap align-top"
                        >
                          {isCompleted ? formatWeight(rec.dustWeight, false) : '—'}
                        </td>
                        <td className="py-2.5 pl-1 pr-2.5 text-right align-top">
                          <button
                            type="button"
                            aria-label={`Delete machining record ${rec.transactionId}`}
                            onClick={() => onDeleteMachiningRecord(rec.transactionId)}
                            className="p-1 text-slate-400 hover:text-red-700 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
