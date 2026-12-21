import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Database,
  Download,
  Edit2,
  Fingerprint,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  ScanFace,
  Trash2,
} from 'lucide-react';
import type {
  BackupSettings,
  CompanyProfile,
  DatabaseState,
  MetalType,
  SecurityMode,
} from '../types/models';
import { RELATIONAL_SQL_SCHEMA } from '../db/schema';
import { BackupRestorePanel } from './BackupRestorePanel';

interface ProfileSettingsViewProps {
  mode: 'PROFILE' | 'SETTINGS' | 'BACKUP';
  db: DatabaseState;
  onSwitchTab: (tab: 'PROFILE' | 'SETTINGS' | 'BACKUP') => void;
  onUpdateProfile: (updates: Partial<CompanyProfile>) => void;
  onUpdateBackupSettings: (updates: Partial<BackupSettings>) => void;
  onRestoreDatabase: (restored: DatabaseState) => void;
  onLockApp: () => void;
  onAddMasterItem: (name: string) => string | null;
  onUpdateMasterItem: (id: string, name: string) => string | null;
  onDeleteMasterItem: (id: string) => void;
  onAddMasterCaratage: (name: string, metalType: MetalType, purityPercent: number) => string | null;
  onUpdateMasterCaratage: (
    id: string,
    name: string,
    metalType: MetalType,
    purityPercent: number,
  ) => string | null;
  onDeleteMasterCaratage: (id: string) => void;
  onLoadDemoRecords: () => void;
  onResetApp: () => void;
}

export function ProfileSettingsView({
  mode,
  db,
  onSwitchTab,
  onUpdateProfile,
  onUpdateBackupSettings,
  onRestoreDatabase,
  onLockApp,
  onAddMasterItem,
  onUpdateMasterItem,
  onDeleteMasterItem,
  onAddMasterCaratage,
  onUpdateMasterCaratage,
  onDeleteMasterCaratage,
  onLoadDemoRecords,
  onResetApp,
}: ProfileSettingsViewProps) {
  // Profile edit state
  const [companyName, setCompanyName] = useState(db.profile.companyName);
  const [businessAddress, setBusinessAddress] = useState(db.profile.businessAddress);
  const [mobileNumber, setMobileNumber] = useState(db.profile.mobileNumber);
  const [emailAddress, setEmailAddress] = useState(db.profile.emailAddress);
  const [securityMode, setSecurityMode] = useState<SecurityMode>(db.profile.securityMode);
  const [pinCode, setPinCode] = useState(db.profile.pinCode);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [showSchema, setShowSchema] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // Keep profile edit fields synchronized when data is restored from a backup
  useEffect(() => {
    setCompanyName(db.profile.companyName);
    setBusinessAddress(db.profile.businessAddress);
    setMobileNumber(db.profile.mobileNumber);
    setEmailAddress(db.profile.emailAddress);
    setSecurityMode(db.profile.securityMode);
    setPinCode(db.profile.pinCode);
  }, [db.profile]);

  // Settings master lists state
  const [newItemName, setNewItemName] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingItemName, setEditingItemName] = useState('');
  const [itemError, setItemError] = useState<string | null>(null);

  const [newCaratName, setNewCaratName] = useState('');
  const [newCaratMetal, setNewCaratMetal] = useState<MetalType>('GOLD');
  const [newCaratPurity, setNewCaratPurity] = useState('91.6');
  const [editingCaratId, setEditingCaratId] = useState<string | null>(null);
  const [editingCaratName, setEditingCaratName] = useState('');
  const [editingCaratMetal, setEditingCaratMetal] = useState<MetalType>('GOLD');
  const [editingCaratPurity, setEditingCaratPurity] = useState('91.6');
  const [caratError, setCaratError] = useState<string | null>(null);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !businessAddress.trim() || !emailAddress.trim()) {
      setProfileError('Company Name, Business Address, and Email Address are required.');
      return;
    }
    if (!/^\d{4}$/.test(pinCode)) {
      setProfileError('Security PIN must be exactly 4 numeric digits.');
      return;
    }
    setProfileError(null);
    onUpdateProfile({
      companyName: companyName.trim(),
      businessAddress: businessAddress.trim(),
      mobileNumber: mobileNumber.trim(),
      emailAddress: emailAddress.trim(),
      securityMode,
      pinCode,
    });
    setProfileSaved(true);
    setTimeout(() => setProfileSaved(false), 2500);
  };

  const handleExportJsonBackup = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KaratLedger-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header & Profile/Settings Sub-navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Company Identity, 5-Day Google Drive Backup &amp; Master Catalogs
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            {mode === 'PROFILE'
              ? 'Company Profile & Security'
              : mode === 'BACKUP'
                ? 'Backup & Data Restore'
                : 'Master Settings'}
          </h1>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Profile, Settings, and Backup tabs"
            className="grid grid-cols-3 sm:inline-flex items-center p-1 rounded-xl bg-slate-200/75 border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'PROFILE'}
              onClick={() => onSwitchTab('PROFILE')}
              className={`min-h-[38px] px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-medium whitespace-nowrap text-center ${
                mode === 'PROFILE' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              Profile
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'SETTINGS'}
              onClick={() => onSwitchTab('SETTINGS')}
              className={`min-h-[38px] px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-medium whitespace-nowrap text-center ${
                mode === 'SETTINGS' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              Settings
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'BACKUP'}
              onClick={() => onSwitchTab('BACKUP')}
              className={`min-h-[38px] px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-medium whitespace-nowrap text-center ${
                mode === 'BACKUP' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              Backup &amp; Restore
            </button>
          </div>

          <button
            type="button"
            onClick={onLockApp}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap self-start sm:self-auto"
          >
            <Lock className="w-4 h-4" />
            Lock Vault
          </button>
        </div>
      </div>

      {mode === 'BACKUP' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Located under Master Settings · 5-day rolling Google Drive backup &amp; restore
            </p>
            <button
              type="button"
              onClick={() => onSwitchTab('SETTINGS')}
              className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-2"
            >
              Back to Master Settings
            </button>
          </div>
          <BackupRestorePanel
            db={db}
            onUpdateBackupSettings={onUpdateBackupSettings}
            onRestoreDatabase={onRestoreDatabase}
            onOpenProfileTab={() => onSwitchTab('PROFILE')}
          />
        </div>
      ) : mode === 'PROFILE' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Editable Company Profile & Security Form */}
          <form
            onSubmit={handleSaveProfile}
            className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5"
          >
            <h2 className="text-base font-bold text-slate-950 border-b border-slate-200 pb-3">
              Business Header & Access Control
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="edit-company" className="block text-xs font-medium text-slate-700 mb-1">
                  Company Name
                </label>
                <input
                  id="edit-company"
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="edit-address" className="block text-xs font-medium text-slate-700 mb-1">
                  Business Address
                </label>
                <textarea
                  id="edit-address"
                  rows={2}
                  required
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                />
              </div>
              <div>
                <label htmlFor="edit-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                  Mobile Number
                </label>
                <input
                  id="edit-mobile"
                  type="tel"
                  required
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-sm"
                />
              </div>
              <div>
                <label htmlFor="edit-email" className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  id="edit-email"
                  type="email"
                  required
                  value={emailAddress}
                  onChange={(e) => setEmailAddress(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <fieldset className="space-y-2 pt-2 border-t border-slate-200">
              <legend className="text-xs font-semibold text-slate-800">
                App Unlock Security Mode
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'PIN', label: '4-Digit PIN', icon: KeyRound },
                    { id: 'FINGERPRINT', label: 'Fingerprint', icon: Fingerprint },
                    { id: 'FACE', label: 'Face Recognition', icon: ScanFace },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={securityMode === id}
                    onClick={() => setSecurityMode(id)}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border flex items-center gap-2.5 text-sm font-medium transition-colors ${
                      securityMode === id
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">{label}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <div>
              <label htmlFor="edit-pin" className="block text-xs font-medium text-slate-700 mb-1">
                4-Digit Security PIN (Mandatory Fallback)
              </label>
              <input
                id="edit-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="w-44 min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-base tracking-[0.35em]"
              />
            </div>

            {profileError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {profileError}
              </p>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                Save Profile Changes
              </button>
              {profileSaved && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                  <Check className="w-4 h-4" />
                  Profile updated
                </span>
              )}
            </div>
          </form>

          {/* Offline Database Integrity & Schema Panel */}
          <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-slate-200 pb-3">
              <Database className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-bold text-slate-950">Offline Relational Storage</h2>
                <p className="text-xs text-slate-500">Schema v{db.schemaVersion} · IndexedDB + Sync Cache</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <dt className="text-slate-500">Karigars</dt>
                <dd className="font-mono-num text-lg font-bold text-slate-950 mt-0.5">{db.goldsmiths.length}</dd>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <dt className="text-slate-500">Ledger Entries</dt>
                <dd className="font-mono-num text-lg font-bold text-slate-950 mt-0.5">
                  {db.goldsmithTransactions.length}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <dt className="text-slate-500">Die Cutting</dt>
                <dd className="font-mono-num text-lg font-bold text-slate-950 mt-0.5">
                  {db.dieCuttingRecords.length}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <dt className="text-slate-500">Machining &amp; Enamel</dt>
                <dd className="font-mono-num text-lg font-bold text-slate-950 mt-0.5">
                  {db.machiningRecords.length}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onSwitchTab('BACKUP')}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                <Cloud className="w-4 h-4" />
                Google Drive 5-Day Backup &amp; Restore
              </button>
              <button
                type="button"
                onClick={handleExportJsonBackup}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Download className="w-4 h-4" />
                Export Offline JSON Backup
              </button>
              <button
                type="button"
                onClick={() => setShowSchema((v) => !v)}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                {showSchema ? 'Hide SQLite / Room DDL Schema' : 'Inspect SQLite / Room DDL Schema'}
              </button>
              <button
                type="button"
                onClick={onLoadDemoRecords}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Load Sample Workshop Dataset
              </button>

              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset & Restart First-Time Onboarding
                </button>
              ) : (
                <div className="p-3 rounded-xl border border-red-300 bg-red-50 space-y-2">
                  <p className="text-xs font-medium text-red-900">
                    Erase all local workshop records and return to OTP onboarding?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmReset(false);
                        onResetApp();
                      }}
                      className="flex-1 min-h-[38px] rounded-lg bg-red-700 text-white text-xs font-semibold"
                    >
                      Confirm Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {showSchema && (
              <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono-num text-[11px] leading-relaxed overflow-x-auto max-h-72">
                {RELATIONAL_SQL_SCHEMA}
              </pre>
            )}
          </section>
        </div>
      ) : (
        /* MASTER SETTINGS: CLOUD BACKUP CARD + ITEM NAMES & CARATAGE CRUD */
        <div className="space-y-5">
          {/* Cloud Backup & Restore Entry Card (Moved to Settings Page) */}
          <section className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-[#8A5D0F] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-slate-950">
                  Cloud Backup &amp; Data Restore (Google Drive)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Keep 5 days of encrypted workshop snapshots in Google Drive for{' '}
                  <span className="font-medium text-slate-800">
                    {db.backupSettings?.identityMode === 'MOBILE'
                      ? db.profile.mobileNumber || 'registered mobile'
                      : db.profile.emailAddress || 'profile Gmail'}
                  </span>{' '}
                  or restore anytime.
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="settings-cloud-backup-btn"
              onClick={() => onSwitchTab('BACKUP')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Cloud className="w-4 h-4" />
              Open Cloud Backup
            </button>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Master Item Names */}
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-950">
                Master Item Names ({db.masterItems.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Populates dropdowns across Karigar Ledgers, Die Cutting, and Machining &amp; Enamel.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const err = onAddMasterItem(newItemName);
                if (err) setItemError(err);
                else {
                  setItemError(null);
                  setNewItemName('');
                }
              }}
              className="flex gap-2"
            >
              <label htmlFor="settings-new-item" className="sr-only">
                Add new master item name
              </label>
              <input
                id="settings-new-item"
                type="text"
                placeholder="e.g. Mangalsutra, Nose Pin..."
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
                className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 min-h-[44px] px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 shrink-0"
              >
                <Plus className="w-4 h-4" />
                Add Item
              </button>
            </form>
            {itemError && <p className="text-xs font-medium text-red-700">{itemError}</p>}

            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {db.masterItems.map((item) => (
                <li key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm">
                  {editingItemId === item.id ? (
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Edit item ${item.name}`}
                        value={editingItemName}
                        onChange={(e) => setEditingItemName(e.target.value)}
                        className="flex-1 min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const err = onUpdateMasterItem(item.id, editingItemName);
                          if (!err) setEditingItemId(null);
                          else setItemError(err);
                        }}
                        className="min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs font-medium"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingItemId(null)}
                        className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="font-medium text-slate-900">{item.name}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${item.name}`}
                          onClick={() => {
                            setEditingItemId(item.id);
                            setEditingItemName(item.name);
                          }}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-500 hover:text-slate-950 rounded-lg"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${item.name}`}
                          onClick={() => onDeleteMasterItem(item.id)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-red-700 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* Master Caratage / Purity Names */}
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-950">
                Master Caratage / Purity ({db.masterCaratages.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Segregated purity standards for Gold (24K, 22K, 18K) and Silver (99.9, 92.5).
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const purity = Number(newCaratPurity);
                if (!Number.isFinite(purity) || purity <= 0 || purity > 100) {
                  setCaratError('Purity % must be between 0.1 and 100.');
                  return;
                }
                const err = onAddMasterCaratage(newCaratName, newCaratMetal, purity);
                if (err) setCaratError(err);
                else {
                  setCaratError(null);
                  setNewCaratName('');
                }
              }}
              className="space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  aria-label="New caratage name"
                  placeholder="e.g. 20K (833)"
                  value={newCaratName}
                  onChange={(e) => setNewCaratName(e.target.value)}
                  className="sm:col-span-5 min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  aria-label="Metal for new caratage"
                  value={newCaratMetal}
                  onChange={(e) => setNewCaratMetal(e.target.value as MetalType)}
                  className="sm:col-span-3 min-h-[44px] px-2.5 rounded-xl border border-slate-300 bg-white text-sm"
                >
                  <option value="GOLD">Gold</option>
                  <option value="SILVER">Silver</option>
                </select>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  max="100"
                  aria-label="Purity percent"
                  value={newCaratPurity}
                  onChange={(e) => setNewCaratPurity(e.target.value)}
                  className="sm:col-span-4 min-h-[44px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1 min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
              >
                <Plus className="w-4 h-4" />
                Add Caratage / Purity
              </button>
            </form>
            {caratError && <p className="text-xs font-medium text-red-700">{caratError}</p>}

            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {db.masterCaratages.map((c) => (
                <li key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm">
                  {editingCaratId === c.id ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Edit caratage ${c.name}`}
                        value={editingCaratName}
                        onChange={(e) => setEditingCaratName(e.target.value)}
                        className="flex-1 min-w-[110px] min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-sm"
                      />
                      <select
                        aria-label="Edit metal"
                        value={editingCaratMetal}
                        onChange={(e) => setEditingCaratMetal(e.target.value as MetalType)}
                        className="min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs"
                      >
                        <option value="GOLD">Gold</option>
                        <option value="SILVER">Silver</option>
                      </select>
                      <input
                        type="number"
                        step="0.1"
                        value={editingCaratPurity}
                        onChange={(e) => setEditingCaratPurity(e.target.value)}
                        className="w-20 min-h-[38px] px-2 rounded-lg border border-slate-300 font-mono-num text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const err = onUpdateMasterCaratage(
                            c.id,
                            editingCaratName,
                            editingCaratMetal,
                            Number(editingCaratPurity),
                          );
                          if (!err) setEditingCaratId(null);
                          else setCaratError(err);
                        }}
                        className="min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <span className="font-medium text-slate-900">{c.name}</span>
                        <span className="text-xs text-slate-500 ml-2 font-mono-num">
                          · {c.metalType === 'GOLD' ? 'Gold' : 'Silver'} · {c.purityPercent}%
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${c.name}`}
                          onClick={() => {
                            setEditingCaratId(c.id);
                            setEditingCaratName(c.name);
                            setEditingCaratMetal(c.metalType);
                            setEditingCaratPurity(String(c.purityPercent));
                          }}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-500 hover:text-slate-950 rounded-lg"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${c.name}`}
                          onClick={() => onDeleteMasterCaratage(c.id)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-red-700 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
          </div>
        </div>
      )}
    </div>
  );
}
