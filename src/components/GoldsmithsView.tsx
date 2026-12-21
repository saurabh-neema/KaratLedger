import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookUser,
  Camera,
  CheckCircle2,
  Clock,
  Edit2,
  Image as ImageIcon,
  KeyRound,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  DatabaseState,
  Goldsmith,
  GoldsmithTransaction,
  MetalType,
  PrintReportRequest,
  TransactionType,
} from '../types/models';
import type { MaterialDispatchRecord } from '../types/karigarSync';
import {
  buildGoldsmithLedger,
  computeGoldsmithCaratBreakdown,
  computeGoldsmithMetalSummary,
} from '../lib/ledger';
import {
  addWeights,
  formatWeight,
  generateDateTimeId,
  getTodayIsoDate,
  isValidDecimalWeightInput,
  parseWeightInput,
} from '../lib/precision';
import { compressImageFile } from '../lib/imageUtils';
import {
  isNativeContactPickerSupported,
  parseVCardText,
  pickFromNativeContactBook,
  type ImportedContact,
} from '../lib/contacts';
import { Avatar } from './Avatar';
import { CameraModal } from './CameraModal';
import { MetalToggle } from './MetalToggle';

interface GoldsmithsViewProps {
  db: DatabaseState;
  activeMetal: MetalType;
  selectedGoldsmithId?: string | null;
  dispatches?: MaterialDispatchRecord[];
  onChangeMetal: (metal: MetalType) => void;
  onSaveGoldsmith: (gs: Goldsmith, isEdit: boolean) => void;
  onDeleteGoldsmith: (id: string) => string | null;
  onAddTransaction: (tx: GoldsmithTransaction) => void;
  onToggleWorkStatus: (transactionId: string) => void;
  onDeleteTransaction: (transactionId: string) => void;
  onOpenKarigarInvite?: (gs: Goldsmith, forceNewOtp?: boolean) => void;
  onPrint: (req: PrintReportRequest) => void;
}

export function GoldsmithsView({
  db,
  activeMetal,
  selectedGoldsmithId,
  dispatches = [],
  onChangeMetal,
  onSaveGoldsmith,
  onDeleteGoldsmith,
  onAddTransaction,
  onToggleWorkStatus,
  onDeleteTransaction,
  onOpenKarigarInvite,
  onPrint,
}: GoldsmithsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    selectedGoldsmithId || db.goldsmiths[0]?.id || null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [caratFilter, setCaratFilter] = useState<string>('ALL');
  const [rosterError, setRosterError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedGoldsmithId) {
      setSelectedId(selectedGoldsmithId);
    }
  }, [selectedGoldsmithId]);

  useEffect(() => {
    setCaratFilter('ALL');
  }, [selectedId, activeMetal]);

  // Statement Date Range Filter
  const today = getTodayIsoDate();
  const monthStart = `${today.slice(0, 8)}01`;
  const [stmtStart, setStmtStart] = useState(monthStart);
  const [stmtEnd, setStmtEnd] = useState(today);

  // Add/Edit Karigar Profile Modal State
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [editingGs, setEditingGs] = useState<Goldsmith | null>(null);
  const [gsName, setGsName] = useState('');
  const [gsMobile, setGsMobile] = useState('');
  const [gsAddress, setGsAddress] = useState('');
  const [gsPhoto, setGsPhoto] = useState<string | null>(null);
  const [gsFormError, setGsFormError] = useState<string | null>(null);
  const [gsContactNotice, setGsContactNotice] = useState<string | null>(null);
  const [importedContactsList, setImportedContactsList] = useState<ImportedContact[]>([]);
  const [importedContactSearch, setImportedContactSearch] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);
  const nativeContactPickerAvailable = isNativeContactPickerSupported();

  // Add Transaction Modal State
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [txId, setTxId] = useState('');
  const [txGoldsmithId, setTxGoldsmithId] = useState('');
  const [txGoldsmithSearch, setTxGoldsmithSearch] = useState('');
  const [txType, setTxType] = useState<TransactionType>('DEBIT');
  const [txMetal, setTxMetal] = useState<MetalType>(activeMetal);
  const [txItemName, setTxItemName] = useState(db.masterItems[0]?.name || '');
  const [txOrnamentName, setTxOrnamentName] = useState('');
  const [txWeight, setTxWeight] = useState('');
  const [txIncludeWastage, setTxIncludeWastage] = useState(false);
  const [txWastageWeight, setTxWastageWeight] = useState('');
  const [txCarat, setTxCarat] = useState('');
  const [txDate, setTxDate] = useState(today);
  const [txNotes, setTxNotes] = useState('');
  const [txError, setTxError] = useState<string | null>(null);

  const filteredGoldsmiths = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.goldsmiths.filter(
      (g) =>
        !q ||
        g.name.toLowerCase().includes(q) ||
        g.mobileNumber.toLowerCase().includes(q),
    );
  }, [db.goldsmiths, searchQuery]);

  const selectedGoldsmith =
    db.goldsmiths.find((g) => g.id === selectedId) || filteredGoldsmiths[0] || null;

  const goldSummary = selectedGoldsmith
    ? computeGoldsmithMetalSummary(db.goldsmithTransactions, selectedGoldsmith.id, 'GOLD')
    : null;
  const silverSummary = selectedGoldsmith
    ? computeGoldsmithMetalSummary(db.goldsmithTransactions, selectedGoldsmith.id, 'SILVER')
    : null;

  const caratBreakdown = useMemo(() => {
    if (!selectedGoldsmith) return [];
    return computeGoldsmithCaratBreakdown(
      db.goldsmithTransactions,
      selectedGoldsmith.id,
      activeMetal,
    );
  }, [db.goldsmithTransactions, selectedGoldsmith, activeMetal]);

  const activeLedger = useMemo(() => {
    if (!selectedGoldsmith) return [];
    return buildGoldsmithLedger(
      db.goldsmithTransactions,
      selectedGoldsmith.id,
      activeMetal,
      caratFilter,
    );
  }, [db.goldsmithTransactions, selectedGoldsmith, activeMetal, caratFilter]);

  const txModalSelectedCaratSummary = useMemo(() => {
    if (!txGoldsmithId || !txCarat) return null;
    const breakdown = computeGoldsmithCaratBreakdown(
      db.goldsmithTransactions,
      txGoldsmithId,
      txMetal,
    );
    return breakdown.find((b) => b.carat === txCarat) || null;
  }, [db.goldsmithTransactions, txGoldsmithId, txMetal, txCarat]);

  const openAddGoldsmith = () => {
    setEditingGs(null);
    setGsName('');
    setGsMobile('');
    setGsAddress('');
    setGsPhoto(null);
    setGsFormError(null);
    setGsContactNotice(null);
    setImportedContactsList([]);
    setImportedContactSearch('');
    setIsProfileModalOpen(true);
  };

  const openEditGoldsmith = (gs: Goldsmith) => {
    setEditingGs(gs);
    setGsName(gs.name);
    setGsMobile(gs.mobileNumber);
    setGsAddress(gs.address);
    setGsPhoto(gs.photoDataUrl);
    setGsFormError(null);
    setGsContactNotice(null);
    setImportedContactsList([]);
    setImportedContactSearch('');
    setIsProfileModalOpen(true);
  };

  const applyImportedContact = (contact: ImportedContact, sourceLabel: string) => {
    if (contact.name) setGsName(contact.name);
    if (contact.mobileNumber) setGsMobile(contact.mobileNumber);
    if (contact.address) setGsAddress(contact.address);
    setImportedContactsList([]);
    setImportedContactSearch('');
    setGsFormError(null);
    const label = contact.name || contact.mobileNumber || 'contact';
    setGsContactNotice(`Imported "${label}" from ${sourceLabel}.`);
  };

  const handlePickFromDeviceContacts = async () => {
    setGsFormError(null);
    setGsContactNotice(null);
    if (!nativeContactPickerAvailable) {
      // Fall back smoothly to the .vcf Contact Book file import
      vcfInputRef.current?.click();
      return;
    }
    try {
      const picked = await pickFromNativeContactBook();
      if (!picked) return;
      applyImportedContact(picked, 'Phone Contact Book');
    } catch {
      setGsFormError(
        'Could not open Phone Contact Book in this browser. Use "Import Contact (.vcf)" instead.',
      );
    }
  };

  const handleVcfFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseVCardText(text);
      if (parsed.length === 0) {
        setGsFormError('No valid contact entries were found in the selected .vcf file.');
        setGsContactNotice(null);
        return;
      }
      if (parsed.length === 1) {
        applyImportedContact(parsed[0], 'Contact Book (.vcf)');
      } else {
        setImportedContactsList(parsed);
        setImportedContactSearch('');
        setGsFormError(null);
        setGsContactNotice(
          `Found ${parsed.length} contacts in ${file.name}. Select a karigar below to auto-fill.`,
        );
      }
    } catch {
      setGsFormError('Unable to read the selected contact file. Please export a valid .vcf vCard.');
    } finally {
      e.target.value = '';
    }
  };

  const filteredImportedContacts = useMemo(() => {
    const q = importedContactSearch.trim().toLowerCase();
    return importedContactsList.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.mobileNumber.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q),
    );
  }, [importedContactsList, importedContactSearch]);

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 320, 0.82);
      setGsPhoto(compressed);
      setGsFormError(null);
    } catch {
      setGsFormError('Unable to compress selected image. Please choose a valid photo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveGoldsmithSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!gsName.trim()) {
      setGsFormError('Goldsmith Name is required.');
      return;
    }
    if (!gsMobile.trim() || gsMobile.replace(/\D/g, '').length < 10) {
      setGsFormError('Enter a valid 10-digit Mobile Number.');
      return;
    }
    if (!gsAddress.trim()) {
      setGsFormError('Address is required.');
      return;
    }

    const nowIso = new Date().toISOString();
    const record: Goldsmith = {
      id: editingGs?.id || `gs-${Date.now()}`,
      name: gsName.trim(),
      mobileNumber: gsMobile.trim(),
      address: gsAddress.trim(),
      photoDataUrl: gsPhoto,
      createdAt: editingGs?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    onSaveGoldsmith(record, Boolean(editingGs));
    setSelectedId(record.id);
    setIsProfileModalOpen(false);
  };

  const openNewTransaction = (presetMetal: MetalType = activeMetal) => {
    const freshId = generateDateTimeId(
      'GS',
      new Date(),
      db.goldsmithTransactions.map((t) => t.transactionId),
    );
    const matchingCarat =
      db.masterCaratages.find((c) => c.metalType === presetMetal)?.name ||
      db.masterCaratages[0]?.name ||
      '';
    setTxId(freshId);
    setTxGoldsmithId(selectedGoldsmith?.id || db.goldsmiths[0]?.id || '');
    setTxGoldsmithSearch('');
    setTxType('DEBIT');
    setTxMetal(presetMetal);
    setTxItemName(db.masterItems[0]?.name || '');
    setTxOrnamentName('');
    setTxWeight('');
    setTxIncludeWastage(false);
    setTxWastageWeight('');
    setTxCarat(matchingCarat);
    setTxDate(today);
    setTxNotes('');
    setTxError(null);
    setIsTxModalOpen(true);
  };

  const handleTxMetalChange = (m: MetalType) => {
    setTxMetal(m);
    const match = db.masterCaratages.find((c) => c.metalType === m);
    if (match) setTxCarat(match.name);
  };

  const handleTxTypeChange = (nextType: TransactionType) => {
    setTxType(nextType);
    if (nextType === 'DEBIT') {
      setTxIncludeWastage(false);
      setTxWastageWeight('');
    } else {
      setTxOrnamentName('');
    }
  };

  const handleTxSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!txGoldsmithId) {
      setTxError('Select a registered Goldsmith.');
      return;
    }
    if (!txItemName) {
      setTxError('Select an Item Name.');
      return;
    }
    const parsedW = parseWeightInput(txWeight);
    if (parsedW === null || parsedW <= 0) {
      setTxError('Enter a valid Weight (> 0, up to 3 decimals).');
      return;
    }

    let parsedWastage = 0;
    if (txType === 'CREDIT' && txIncludeWastage) {
      const w = parseWeightInput(txWastageWeight);
      if (w === null || w <= 0) {
        setTxError('Enter a valid Allowed Wastage Weight (> 0, up to 3 decimals).');
        return;
      }
      parsedWastage = w;
    }

    if (!txCarat) {
      setTxError('Select a Carat / Purity.');
      return;
    }

    const cleanedOrnament = txType === 'DEBIT' ? txOrnamentName.trim() : '';

    const record: GoldsmithTransaction = {
      transactionId: txId,
      goldsmithId: txGoldsmithId,
      transactionType: txType,
      metalType: txMetal,
      itemName: txItemName,
      ornamentName: cleanedOrnament || undefined,
      workStatus: cleanedOrnament ? 'WIP' : undefined,
      weight: parsedW,
      wastageWeight: parsedWastage,
      carat: txCarat,
      notes: txNotes.trim(),
      transactionDate: txDate,
      createdAt: new Date().toISOString(),
    };

    onAddTransaction(record);
    setSelectedId(record.goldsmithId);
    onChangeMetal(record.metalType);
    setIsTxModalOpen(false);
  };

  const txModalCarats = useMemo(() => {
    const matched = db.masterCaratages.filter((c) => c.metalType === txMetal);
    return matched.length > 0 ? matched : db.masterCaratages;
  }, [db.masterCaratages, txMetal]);

  const txModalGoldsmithOptions = useMemo(() => {
    const q = txGoldsmithSearch.trim().toLowerCase();
    return db.goldsmiths.filter(
      (g) => !q || g.name.toLowerCase().includes(q) || g.mobileNumber.includes(q),
    );
  }, [db.goldsmiths, txGoldsmithSearch]);

  const activeSummary = activeMetal === 'GOLD' ? goldSummary : silverSummary;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Segregated Gold & Silver Karigar Accounts
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Goldsmith (Karigar) Ledger
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openAddGoldsmith}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-50 whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            Add Karigar
          </button>
          <button
            type="button"
            disabled={db.goldsmiths.length === 0}
            onClick={() => openNewTransaction(activeMetal)}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Record Transaction
          </button>
        </div>
      </div>

      {rosterError && (
        <p role="alert" className="text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {rosterError}
        </p>
      )}

      {/* Adaptive Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Pane: Karigar Directory */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-3 border-b border-slate-200">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <label htmlFor="karigar-search" className="sr-only">
                Search goldsmiths
              </label>
              <input
                id="karigar-search"
                type="search"
                placeholder="Search karigar name or mobile..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>
          </div>

          {filteredGoldsmiths.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-sm text-slate-600">No goldsmith profiles found.</p>
              <button
                type="button"
                onClick={openAddGoldsmith}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium"
              >
                <UserPlus className="w-4 h-4" />
                Add First Goldsmith
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
              {filteredGoldsmiths.map((gs) => {
                const gBal = computeGoldsmithMetalSummary(db.goldsmithTransactions, gs.id, 'GOLD');
                const sBal = computeGoldsmithMetalSummary(db.goldsmithTransactions, gs.id, 'SILVER');
                const isSelected = selectedGoldsmith?.id === gs.id;
                return (
                  <li key={gs.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(gs.id);
                        setRosterError(null);
                      }}
                      className={`w-full p-3.5 text-left flex items-center gap-3 transition-colors ${
                        isSelected ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <Avatar src={gs.photoDataUrl} name={gs.name} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-950 truncate">{gs.name}</p>
                        <p className="text-xs font-mono-num text-slate-500">{gs.mobileNumber}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] font-mono-num">
                          <span className="text-[#8A5D0F] font-medium">
                            Au {formatWeight(gBal.netBalance)}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-slate-600 font-medium">
                            Ag {formatWeight(sBal.netBalance)}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right Pane: Selected Karigar Profile & Strictly Segregated Ledger */}
        <div className="lg:col-span-8 space-y-4">
          {selectedGoldsmith ? (
            <>
              {/* Profile Header Card */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <Avatar src={selectedGoldsmith.photoDataUrl} name={selectedGoldsmith.name} size="lg" />
                  <div className="min-w-0">
                    <h2 className="text-xl font-bold text-slate-950 truncate">
                      {selectedGoldsmith.name}
                    </h2>
                    <p className="text-xs font-mono-num text-slate-600 mt-0.5">
                      {selectedGoldsmith.mobileNumber}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                      {selectedGoldsmith.address}
                    </p>
                    {(selectedGoldsmith.whatsappNumber || selectedGoldsmith.emailId) && (
                      <p className="text-[11px] text-emerald-800 mt-1 font-medium">
                        {selectedGoldsmith.whatsappNumber
                          ? `WhatsApp: ${selectedGoldsmith.whatsappNumber}`
                          : ''}
                        {selectedGoldsmith.whatsappNumber && selectedGoldsmith.emailId ? ' · ' : ''}
                        {selectedGoldsmith.emailId ? `Email: ${selectedGoldsmith.emailId}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onOpenKarigarInvite && (
                    <button
                      type="button"
                      onClick={() => onOpenKarigarInvite(selectedGoldsmith, false)}
                      data-testid="gs-open-invite-otp-btn"
                      aria-label={`Send App Invite and OTP to ${selectedGoldsmith.name}`}
                      className="inline-flex items-center gap-1.5 min-h-[42px] px-3 py-2 rounded-xl border border-[#DFC07A] bg-[#FFFBF0] text-xs font-semibold text-[#7A520D] hover:bg-[#FEF3D6]"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      App OTP
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditGoldsmith(selectedGoldsmith)}
                    aria-label={`Edit profile for ${selectedGoldsmith.name}`}
                    className="inline-flex items-center gap-1.5 min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete goldsmith ${selectedGoldsmith.name}`}
                    onClick={() => {
                      const err = onDeleteGoldsmith(selectedGoldsmith.id);
                      if (err) setRosterError(err);
                      else setRosterError(null);
                    }}
                    className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-300 text-slate-500 hover:text-red-700"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Separate Gold Ledger & Silver Ledger Tabs + Statement Print */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-5 pt-4 pb-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div role="tablist" aria-label="Metal ledger tabs" className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeMetal === 'GOLD'}
                      onClick={() => onChangeMetal('GOLD')}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${
                        activeMetal === 'GOLD'
                          ? 'bg-[#8A5D0F] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Gold Ledger
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeMetal === 'SILVER'}
                      onClick={() => onChangeMetal('SILVER')}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${
                        activeMetal === 'SILVER'
                          ? 'bg-[#334155] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Silver Ledger
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => openNewTransaction(activeMetal)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Add {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} Entry
                  </button>
                </div>

                {/* Running Summary Strip (Strictly Single Metal + Separate Allowed Wastage Salary Account) */}
                {activeSummary && (
                  <div
                    className={`grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 ${
                      activeMetal === 'GOLD' ? 'bg-[#FFFDF7]' : 'bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="p-4">
                      <p className="text-xs text-slate-500">Total Debit (Issued)</p>
                      <p className="mt-1 text-base sm:text-lg font-bold font-mono-num text-slate-950" data-testid="ledger-total-debit">
                        {formatWeight(activeSummary.totalDebit)}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-slate-500">Total Credit (Received)</p>
                      <p className="mt-1 text-base sm:text-lg font-bold font-mono-num text-emerald-800" data-testid="ledger-total-credit">
                        {formatWeight(activeSummary.totalCredit)}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-slate-500">Allowed Wastage (Salary)</p>
                      <p className="mt-1 text-base sm:text-lg font-bold font-mono-num text-amber-800" data-testid="ledger-total-wastage">
                        {formatWeight(activeSummary.totalWastage)}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-slate-500">
                        Net {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} Balance
                      </p>
                      <p className="mt-1 text-base sm:text-lg font-bold font-mono-num text-slate-950" data-testid="ledger-net-balance">
                        {formatWeight(activeSummary.netBalance)}
                      </p>
                    </div>
                  </div>
                )}

                {/* Carat-Wise Breakdown: Issued, Received, Wastage & Pending per Caratage */}
                <div
                  className="px-5 py-4 border-b border-slate-200 bg-white space-y-3"
                  data-testid="gs-carat-summary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Carat-Wise {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} Tracking
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Issued, received, wastage &amp; pending tracked separately per caratage · Click a carat to filter ledger
                      </p>
                    </div>
                    {caratFilter !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => setCaratFilter('ALL')}
                        data-testid="gs-carat-clear-filter"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 transition-colors"
                      >
                        Showing {caratFilter} · Clear
                      </button>
                    )}
                  </div>

                  {caratBreakdown.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No {activeMetal.toLowerCase()} caratage entries recorded yet for {selectedGoldsmith.name}.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr
                            className={`border-b border-slate-200 text-[11px] font-semibold text-slate-600 ${
                              activeMetal === 'GOLD' ? 'bg-[#FFFBF0]' : 'bg-slate-50'
                            }`}
                          >
                            <th className="py-2 px-3">Caratage / Purity</th>
                            <th className="py-2 px-3 text-right">Issued (g)</th>
                            <th className="py-2 px-3 text-right">Received (g)</th>
                            <th className="py-2 px-3 text-right">Wastage (g)</th>
                            <th className="py-2 px-3 text-right">Pending (g)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {caratBreakdown.map((row) => {
                            const isFiltered = caratFilter === row.carat;
                            return (
                              <tr
                                key={row.carat}
                                data-testid={`gs-carat-row-${row.carat}`}
                                onClick={() =>
                                  setCaratFilter((prev) => (prev === row.carat ? 'ALL' : row.carat))
                                }
                                className={`cursor-pointer transition-colors ${
                                  isFiltered
                                    ? activeMetal === 'GOLD'
                                      ? 'bg-amber-50/90'
                                      : 'bg-slate-100'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-slate-950">{row.carat}</span>
                                    <span className="text-[10px] text-slate-500 font-mono-num">
                                      ({row.transactionCount} {row.transactionCount === 1 ? 'tx' : 'txs'})
                                    </span>
                                    {isFiltered && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-white">
                                        Filtered
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td
                                  className="py-2.5 px-3 text-right font-mono-num font-medium text-red-800 whitespace-nowrap"
                                  data-testid={`gs-carat-issued-${row.carat}`}
                                >
                                  {formatWeight(row.issued)}
                                </td>
                                <td
                                  className="py-2.5 px-3 text-right font-mono-num font-medium text-emerald-800 whitespace-nowrap"
                                  data-testid={`gs-carat-received-${row.carat}`}
                                >
                                  {formatWeight(row.received)}
                                </td>
                                <td
                                  className="py-2.5 px-3 text-right font-mono-num font-medium text-amber-800 whitespace-nowrap"
                                  data-testid={`gs-carat-wastage-${row.carat}`}
                                >
                                  {formatWeight(row.wastage)}
                                </td>
                                <td
                                  className={`py-2.5 px-3 text-right font-mono-num font-bold whitespace-nowrap ${
                                    row.pending > 0
                                      ? 'text-slate-950'
                                      : row.pending === 0
                                        ? 'text-emerald-800'
                                        : 'text-indigo-800'
                                  }`}
                                  data-testid={`gs-carat-pending-${row.carat}`}
                                >
                                  {formatWeight(row.pending)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Statement Print Date-Range Bar */}
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="stmt-start" className="block text-[11px] font-medium text-slate-600 mb-1">
                      Statement Start
                    </label>
                    <input
                      id="stmt-start"
                      type="date"
                      value={stmtStart}
                      onChange={(e) => setStmtStart(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-num text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="stmt-end" className="block text-[11px] font-medium text-slate-600 mb-1">
                      Statement End
                    </label>
                    <input
                      id="stmt-end"
                      type="date"
                      value={stmtEnd}
                      onChange={(e) => setStmtEnd(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-num text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onPrint({
                        kind: 'GOLDSMITH_STATEMENT',
                        goldsmithId: selectedGoldsmith.id,
                        metalType: activeMetal,
                        startDate: stmtStart,
                        endDate: stmtEnd,
                      })
                    }
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4" />
                    Print {activeMetal === 'GOLD' ? 'Gold' : 'Silver'} Statement
                  </button>
                </div>

                {/* Running Ledger Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                        <th className="py-3 px-4">Date & Transaction ID</th>
                        <th className="py-3 px-3">Item & Carat</th>
                        <th className="py-3 px-3 text-right">Debit (g)</th>
                        <th className="py-3 px-3 text-right">Credit (g)</th>
                        <th className="py-3 px-3 text-right">Wastage (g)</th>
                        <th className="py-3 px-3 text-right">Carat Bal (g)</th>
                        <th className="py-3 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {activeLedger.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                            No {activeMetal.toLowerCase()} transactions recorded for {selectedGoldsmith.name}.
                          </td>
                        </tr>
                      ) : (
                        activeLedger.map((entry) => {
                          const tx = entry.transaction;
                          const linkedDispatch =
                            tx.transactionType === 'DEBIT'
                              ? dispatches.find((d) => d.transactionId === tx.transactionId)
                              : undefined;
                          return (
                            <tr key={tx.transactionId} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4 font-mono-num text-xs whitespace-nowrap">
                                <div className="font-medium text-slate-900">{tx.transactionDate}</div>
                                <div className="text-[11px] text-slate-500">{tx.transactionId}</div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium text-slate-900">
                                    {tx.itemName}
                                  </span>
                                  {linkedDispatch && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                        linkedDispatch.status === 'ACCEPTED' ||
                                        linkedDispatch.status === 'WEIGHT_ADJUSTED'
                                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                          : linkedDispatch.status === 'WEIGHT_DIFF_REQUESTED'
                                            ? 'bg-amber-50 text-amber-900 border border-amber-300'
                                            : linkedDispatch.status === 'REJECTED'
                                              ? 'bg-red-50 text-red-800 border border-red-200'
                                              : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {linkedDispatch.status === 'PENDING_ACCEPTANCE'
                                        ? 'Karigar Pending'
                                        : linkedDispatch.status === 'ACCEPTED'
                                          ? 'Karigar Accepted'
                                          : linkedDispatch.status === 'WEIGHT_DIFF_REQUESTED'
                                            ? 'Wt Diff Raised'
                                            : linkedDispatch.status === 'WEIGHT_ADJUSTED'
                                              ? 'Wt Adjusted'
                                              : 'Karigar Rejected'}
                                    </span>
                                  )}
                                  {tx.transactionType === 'DEBIT' && tx.ornamentName && (
                                    <button
                                      type="button"
                                      onClick={() => onToggleWorkStatus(tx.transactionId)}
                                      title="Toggle Work in Progress / Finished"
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                                        tx.workStatus === 'FINISHED'
                                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                                          : 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100'
                                      }`}
                                    >
                                      {tx.workStatus === 'FINISHED' ? (
                                        <CheckCircle2 className="w-3 h-3" />
                                      ) : (
                                        <Clock className="w-3 h-3" />
                                      )}
                                      {tx.workStatus === 'FINISHED' ? 'Finished' : 'WIP'}
                                    </button>
                                  )}
                                </div>
                                {tx.transactionType === 'DEBIT' && tx.ornamentName && (
                                  <div className="text-xs font-medium text-[#8A5D0F] mt-0.5">
                                    For: {tx.ornamentName}
                                  </div>
                                )}
                                <div className="text-xs text-slate-500">
                                  {tx.carat}
                                  {tx.notes ? ` · ${tx.notes}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono-num text-red-800 font-medium">
                                {entry.debit > 0 ? formatWeight(entry.debit, false) : '—'}
                              </td>
                              <td className="py-3 px-3 text-right font-mono-num text-emerald-800 font-medium">
                                {entry.credit > 0 ? formatWeight(entry.credit, false) : '—'}
                              </td>
                              <td className="py-3 px-3 text-right font-mono-num text-amber-800 font-medium">
                                {entry.wastage > 0 ? formatWeight(entry.wastage, false) : '—'}
                              </td>
                              <td
                                className="py-3 px-3 text-right font-mono-num whitespace-nowrap"
                                data-testid={`ledger-carat-bal-${tx.transactionId}`}
                              >
                                <div className="font-semibold text-slate-950">
                                  {formatWeight(entry.caratRunningBalance, false)}
                                </div>
                                <div className="text-[10px] text-slate-500 font-sans">
                                  {tx.carat}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right">
                                <button
                                  type="button"
                                  aria-label={`Delete transaction ${tx.transactionId}`}
                                  onClick={() => onDeleteTransaction(tx.transactionId)}
                                  className="p-2 text-slate-400 hover:text-red-700 rounded-lg"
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
              </div>
            </>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
              Add or select a goldsmith to inspect their segregated Gold and Silver ledgers.
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Goldsmith Profile Modal */}
      {isProfileModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gs-profile-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 id="gs-profile-modal-title" className="text-base font-bold text-slate-950">
                {editingGs ? 'Edit Goldsmith Profile' : 'Add Goldsmith (Karigar)'}
              </h2>
              <button
                type="button"
                aria-label="Close goldsmith profile modal"
                onClick={() => setIsProfileModalOpen(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveGoldsmithSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              {/* Import from Contact Book (Phone Contacts API + .vcf Contact Card) */}
              <div
                className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-2.5"
                data-testid="gs-contact-book-panel"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Add from Contact Book
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Auto-fill name, mobile number &amp; address from phone contacts or a .vcf card
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={vcfInputRef}
                      type="file"
                      accept=".vcf,text/vcard,text/x-vcard"
                      onChange={handleVcfFileUpload}
                      data-testid="gs-vcf-file-input"
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={handlePickFromDeviceContacts}
                      data-testid="gs-pick-contact-btn"
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      <BookUser className="w-3.5 h-3.5" />
                      {nativeContactPickerAvailable ? 'Pick from Contact Book' : 'Contact Book (.vcf)'}
                    </button>
                    {nativeContactPickerAvailable && (
                      <button
                        type="button"
                        onClick={() => vcfInputRef.current?.click()}
                        data-testid="gs-import-vcf-btn"
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Import .vcf
                      </button>
                    )}
                  </div>
                </div>

                {gsContactNotice && (
                  <p
                    className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5"
                    data-testid="gs-contact-imported-banner"
                  >
                    {gsContactNotice}
                  </p>
                )}

                {importedContactsList.length > 0 && (
                  <div
                    className="space-y-2 pt-1 border-t border-slate-200"
                    data-testid="gs-vcf-contact-picker"
                  >
                    <input
                      type="search"
                      aria-label="Search imported contacts"
                      placeholder="Search contact name or phone..."
                      value={importedContactSearch}
                      onChange={(e) => setImportedContactSearch(e.target.value)}
                      className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:border-slate-900"
                    />
                    <ul className="max-h-40 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                      {filteredImportedContacts.length === 0 ? (
                        <li className="px-3 py-2 text-xs text-slate-500">
                          No matching contacts in imported file.
                        </li>
                      ) : (
                        filteredImportedContacts.map((c, idx) => (
                          <li key={`${c.name}-${c.mobileNumber}-${idx}`}>
                            <button
                              type="button"
                              onClick={() => applyImportedContact(c, 'Contact Book')}
                              data-testid={`gs-vcf-option-${idx}`}
                              className="w-full px-3 py-2 text-left hover:bg-amber-50/70 transition-colors flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-950 truncate">
                                  {c.name || 'Unnamed Contact'}
                                </p>
                                {c.address && (
                                  <p className="text-[11px] text-slate-500 truncate">{c.address}</p>
                                )}
                              </div>
                              <span className="text-xs font-mono-num font-medium text-slate-700 shrink-0">
                                {c.mobileNumber || '—'}
                              </span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                )}
              </div>

              {/* Photo Capture & Gallery Upload */}
              <div className="flex items-center gap-4">
                <Avatar src={gsPhoto} name={gsName || 'Karigar'} size="lg" />
                <div className="space-y-2 flex-1">
                  <p className="text-xs font-medium text-slate-700">
                    Karigar Photo (compressed offline storage)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleGalleryUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Pick from Gallery
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCameraOpen(true)}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Capture from Camera
                    </button>
                    {gsPhoto && (
                      <button
                        type="button"
                        onClick={() => setGsPhoto(null)}
                        className="min-h-[40px] px-2.5 text-xs font-medium text-red-700 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="gs-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Goldsmith Name
                </label>
                <input
                  id="gs-name"
                  type="text"
                  required
                  placeholder="e.g. Rajeshwar Soni"
                  value={gsName}
                  onChange={(e) => setGsName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                />
              </div>

              <div>
                <label htmlFor="gs-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                  Mobile Number
                </label>
                <input
                  id="gs-mobile"
                  type="tel"
                  inputMode="numeric"
                  required
                  placeholder="e.g. 9819223410"
                  value={gsMobile}
                  onChange={(e) => setGsMobile(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-sm focus:outline-none focus:border-slate-900"
                />
              </div>

              <div>
                <label htmlFor="gs-address" className="block text-xs font-medium text-slate-700 mb-1">
                  Workshop Address
                </label>
                <textarea
                  id="gs-address"
                  rows={2}
                  required
                  placeholder="Bench / shop number, street, city"
                  value={gsAddress}
                  onChange={(e) => setGsAddress(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                />
              </div>

              {gsFormError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {gsFormError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
                >
                  {editingGs ? 'Update Profile' : 'Save Goldsmith'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Goldsmith Transaction Modal */}
      {isTxModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gs-tx-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 id="gs-tx-modal-title" className="text-base font-bold text-slate-950">
                  Record Goldsmith Transaction
                </h2>
                <p className="font-mono-num text-xs text-slate-500">{txId}</p>
              </div>
              <button
                type="button"
                aria-label="Close transaction modal"
                onClick={() => setIsTxModalOpen(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleTxSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <label htmlFor="tx-gs-select" className="block text-xs font-medium text-slate-700">
                    Goldsmith Name (Search & Select)
                  </label>
                  <input
                    type="search"
                    aria-label="Filter goldsmith list"
                    placeholder="Type to filter karigar..."
                    value={txGoldsmithSearch}
                    onChange={(e) => setTxGoldsmithSearch(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                  />
                  <select
                    id="tx-gs-select"
                    value={txGoldsmithId}
                    onChange={(e) => setTxGoldsmithId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    {txModalGoldsmithOptions.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.mobileNumber})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <span className="block text-xs font-medium text-slate-700 mb-1">
                    Transaction Type
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={txType === 'DEBIT'}
                      onClick={() => handleTxTypeChange('DEBIT')}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                        txType === 'DEBIT'
                          ? 'bg-red-700 border-red-700 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Debit (Issued to Karigar)
                    </button>
                    <button
                      type="button"
                      aria-pressed={txType === 'CREDIT'}
                      onClick={() => handleTxTypeChange('CREDIT')}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                        txType === 'CREDIT'
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Credit (Received)
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1">Metal Name</span>
                  <MetalToggle
                    value={txMetal}
                    onChange={handleTxMetalChange}
                    ariaLabel="Transaction metal type"
                    size="sm"
                  />
                </div>

                <div>
                  <label htmlFor="tx-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Transaction Date
                  </label>
                  <input
                    id="tx-date"
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="tx-item" className="block text-xs font-medium text-slate-700 mb-1">
                    Item Name
                  </label>
                  <select
                    id="tx-item"
                    value={txItemName}
                    onChange={(e) => setTxItemName(e.target.value)}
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
                  <label htmlFor="tx-carat" className="block text-xs font-medium text-slate-700 mb-1">
                    Carat / Purity
                  </label>
                  <select
                    id="tx-carat"
                    value={txCarat}
                    onChange={(e) => setTxCarat(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    {txModalCarats.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {txCarat && (
                    <p
                      className="text-[11px] font-mono-num text-slate-600 mt-1"
                      data-testid="tx-modal-carat-pending"
                    >
                      Pending in {txCarat}:{' '}
                      <strong className="text-slate-950">
                        {formatWeight(txModalSelectedCaratSummary?.pending ?? 0)}
                      </strong>
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="tx-weight" className="block text-xs font-medium text-slate-700 mb-1">
                    {txType === 'CREDIT'
                      ? 'Received Weight (grams, 3 decimals)'
                      : 'Issued Weight (grams, 3 decimals)'}
                  </label>
                  <input
                    id="tx-weight"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="e.g. 24.500"
                    value={txWeight}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) {
                        setTxWeight(e.target.value);
                      }
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-base focus:outline-none focus:border-slate-900"
                  />
                </div>

                {/* Issued Section: Ornament Name (For What Item Is Given -> Dashboard WIP) */}
                {txType === 'DEBIT' && (
                  <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-1.5">
                    <label
                      htmlFor="tx-ornament-name"
                      className="block text-xs font-semibold text-amber-950"
                    >
                      Ornament Name (For What Item Is Given)
                    </label>
                    <input
                      id="tx-ornament-name"
                      type="text"
                      list="ornament-item-suggestions"
                      placeholder="e.g. Bridal Kundan Necklace, Meena Bangles Pair..."
                      value={txOrnamentName}
                      onChange={(e) => setTxOrnamentName(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-amber-300 bg-white text-sm focus:outline-none focus:border-slate-900"
                    />
                    <datalist id="ornament-item-suggestions">
                      {db.masterItems.map((item) => (
                        <option key={item.id} value={item.name} />
                      ))}
                    </datalist>
                    <p className="text-[11px] text-amber-900/80">
                      Tracked on the Workshop Dashboard under Work in Progress until marked finished.
                    </p>
                  </div>
                )}

                {/* Received Section: Allowed Wastage (Karigar Salary) Option */}
                {txType === 'CREDIT' && (
                  <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        id="tx-include-wastage"
                        type="checkbox"
                        checked={txIncludeWastage}
                        onChange={(e) => {
                          setTxIncludeWastage(e.target.checked);
                          if (!e.target.checked) setTxWastageWeight('');
                        }}
                        className="mt-0.5 w-4 h-4 rounded border-amber-400 text-slate-900"
                      />
                      <div>
                        <span className="block text-xs font-semibold text-amber-950">
                          Include Allowed Wastage (Karigar Salary)
                        </span>
                        <span className="block text-[11px] text-amber-900/80">
                          Tracked separately as goldsmith making allowance and credited against their {txMetal === 'GOLD' ? 'Gold' : 'Silver'} balance.
                        </span>
                      </div>
                    </label>

                    {txIncludeWastage && (
                      <div className="space-y-2 pt-1">
                        <label
                          htmlFor="tx-wastage-weight"
                          className="block text-xs font-semibold text-amber-950"
                        >
                          Allowed Wastage Weight (grams, 3 decimals)
                        </label>
                        <input
                          id="tx-wastage-weight"
                          type="text"
                          inputMode="decimal"
                          required
                          placeholder="e.g. 1.250"
                          value={txWastageWeight}
                          onChange={(e) => {
                            if (isValidDecimalWeightInput(e.target.value)) {
                              setTxWastageWeight(e.target.value);
                            }
                          }}
                          className="w-full min-h-[44px] px-3.5 rounded-xl border border-amber-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                        />
                        {(() => {
                          const wRec = parseWeightInput(txWeight);
                          const wAllow = parseWeightInput(txWastageWeight);
                          if (wRec !== null && wAllow !== null) {
                            return (
                              <p
                                data-testid="tx-settlement-preview"
                                className="text-[11px] font-mono-num text-amber-950"
                              >
                                Total settled against balance: {formatWeight(wRec)} + {formatWeight(wAllow)} ={' '}
                                <strong>{formatWeight(addWeights(wRec, wAllow))}</strong>
                              </p>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    )}
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label htmlFor="tx-notes" className="block text-xs font-medium text-slate-700 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    id="tx-notes"
                    type="text"
                    placeholder="e.g. Bullion bar issued for bridal necklace"
                    value={txNotes}
                    onChange={(e) => setTxNotes(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>

              {txError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {txError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsTxModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
                >
                  Save Transaction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isCameraOpen && (
        <CameraModal
          onCapture={(dataUrl) => {
            setGsPhoto(dataUrl);
            setIsCameraOpen(false);
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}
    </div>
  );
}
