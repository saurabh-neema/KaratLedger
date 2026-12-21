import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Fingerprint,
  KeyRound,
  Plus,
  ScanFace,
  ShieldCheck,
  Smartphone,
  Trash2,
  Edit2,
} from 'lucide-react';
import type {
  CompanyProfile,
  MasterCaratage,
  MasterItem,
  MetalType,
  SecurityMode,
} from '../types/models';

interface OnboardingFlowProps {
  profile: CompanyProfile;
  masterItems: MasterItem[];
  masterCaratages: MasterCaratage[];
  onVerifiedOtp: (mobileNumber: string) => void;
  onSaveProfile: (updates: {
    companyName: string;
    businessAddress: string;
    mobileNumber: string;
    emailAddress: string;
    securityMode: SecurityMode;
    pinCode: string;
  }) => void;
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
  onCompleteOnboarding: (withDemoData: boolean) => void;
  onLoadDemoWorkshop: () => void;
}

const STEPS = [
  { key: 'OTP', index: 1, title: 'Mobile Verification' },
  { key: 'PROFILE', index: 2, title: 'Company Profile' },
  { key: 'SETTINGS', index: 3, title: 'Master Lists' },
] as const;

export function OnboardingFlow({
  profile,
  masterItems,
  masterCaratages,
  onVerifiedOtp,
  onSaveProfile,
  onAddMasterItem,
  onUpdateMasterItem,
  onDeleteMasterItem,
  onAddMasterCaratage,
  onUpdateMasterCaratage,
  onDeleteMasterCaratage,
  onCompleteOnboarding,
  onLoadDemoWorkshop,
}: OnboardingFlowProps) {
  const step = profile.onboardingStep === 'COMPLETE' ? 'SETTINGS' : profile.onboardingStep;

  // Step 1: Mobile OTP state
  const [mobile, setMobile] = useState(profile.mobileNumber || '');
  const [otpSentCode, setOtpSentCode] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);

  // Step 2: Company Profile state
  const [companyName, setCompanyName] = useState(profile.companyName || '');
  const [businessAddress, setBusinessAddress] = useState(profile.businessAddress || '');
  const [emailAddress, setEmailAddress] = useState(profile.emailAddress || '');
  const [securityMode, setSecurityMode] = useState<SecurityMode>(profile.securityMode || 'PIN');
  const [pinCode, setPinCode] = useState(profile.pinCode || '');
  const [confirmPin, setConfirmPin] = useState(profile.pinCode || '');
  const [profileError, setProfileError] = useState<string | null>(null);

  // Step 3: Initial Master Settings state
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
  const [includeSampleData, setIncludeSampleData] = useState(false);

  const currentStepIdx = step === 'OTP' ? 1 : step === 'PROFILE' ? 2 : 3;

  const handleRequestOtp = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = mobile.replace(/\D/g, '');
    if (cleaned.length < 10 || cleaned.length > 15) {
      setOtpError('Enter a valid 10-digit mobile number.');
      return;
    }
    setOtpError(null);
    // Deterministic 6-digit OTP derived from the mobile number for offline verification
    const generated = String(
      100000 + ((Number(cleaned.slice(-5)) * 7919 + 42013) % 900000),
    );
    setOtpSentCode(generated);
    setOtpInput('');
  };

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpSentCode) {
      setOtpError('Request an OTP code first.');
      return;
    }
    if (otpInput.trim() !== otpSentCode) {
      setOtpError('Incorrect 6-digit OTP. Check the verification code shown above.');
      return;
    }
    setOtpError(null);
    onVerifiedOtp(mobile.replace(/\D/g, ''));
  };

  const handleProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) {
      setProfileError('Company Name is required.');
      return;
    }
    if (!businessAddress.trim()) {
      setProfileError('Business Address is required.');
      return;
    }
    if (!emailAddress.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress.trim())) {
      setProfileError('Enter a valid Business Email Address.');
      return;
    }
    if (!/^\d{4}$/.test(pinCode)) {
      setProfileError('Set a mandatory 4-digit numeric PIN (used as direct unlock or biometric fallback).');
      return;
    }
    if (pinCode !== confirmPin) {
      setProfileError('PIN entries do not match.');
      return;
    }
    setProfileError(null);
    onSaveProfile({
      companyName: companyName.trim(),
      businessAddress: businessAddress.trim(),
      mobileNumber: profile.mobileNumber || mobile.replace(/\D/g, ''),
      emailAddress: emailAddress.trim(),
      securityMode,
      pinCode,
    });
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onAddMasterItem(newItemName);
    if (err) {
      setItemError(err);
    } else {
      setItemError(null);
      setNewItemName('');
    }
  };

  const handleAddCarat = (e: React.FormEvent) => {
    e.preventDefault();
    const purity = Number(newCaratPurity);
    if (!Number.isFinite(purity) || purity <= 0 || purity > 100) {
      setCaratError('Purity % must be between 0.1 and 100.');
      return;
    }
    const err = onAddMasterCaratage(newCaratName, newCaratMetal, purity);
    if (err) {
      setCaratError(err);
    } else {
      setCaratError(null);
      setNewCaratName('');
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col">
      {/* Compact Header */}
      <header className="bg-white border-b border-slate-200 px-5 sm:px-8 h-16 flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0">
          KaratLedger
        </span>
        <button
          type="button"
          onClick={onLoadDemoWorkshop}
          className="min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          Try Demo Workshop
        </button>
      </header>

      <main className="flex-1 flex items-start justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-2xl space-y-6">
          {/* 3-Step Onboarding Progress Rail */}
          <nav aria-label="Onboarding steps" className="grid grid-cols-3 gap-3">
            {STEPS.map((s) => {
              const isDone = currentStepIdx > s.index;
              const isCurrent = currentStepIdx === s.index;
              return (
                <div
                  key={s.key}
                  className={`rounded-xl border px-3.5 py-3 transition-colors ${
                    isCurrent
                      ? 'bg-white border-slate-900'
                      : isDone
                        ? 'bg-white border-emerald-300'
                        : 'bg-slate-100/70 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                    <span
                      className={`w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-mono-num ${
                        isCurrent
                          ? 'bg-slate-900 text-white'
                          : isDone
                            ? 'bg-emerald-700 text-white'
                            : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {isDone ? <Check className="w-3.5 h-3.5" /> : s.index}
                    </span>
                    <span className="truncate">Step {s.index}</span>
                  </div>
                  <p
                    className={`mt-1 text-xs sm:text-sm font-semibold truncate ${
                      isCurrent ? 'text-slate-950' : isDone ? 'text-emerald-800' : 'text-slate-500'
                    }`}
                  >
                    {s.title}
                  </p>
                </div>
              );
            })}
          </nav>

          {/* STEP 1: MOBILE OTP VERIFICATION */}
          {step === 'OTP' && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#8A5D0F]">First-Time Unit Setup</p>
                <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
                  Verify Your Workshop Mobile Number
                </h1>
                <p className="text-sm text-slate-600">
                  Register your primary mobile number via one-time passcode to initialize your offline gold and silver manufacturing ledger.
                </p>
              </div>

              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div>
                  <label htmlFor="onboard-mobile" className="block text-sm font-medium text-slate-800 mb-1.5">
                    Mobile Number
                  </label>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Smartphone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="onboard-mobile"
                        type="tel"
                        inputMode="numeric"
                        placeholder="e.g. 9820456712"
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
                        className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-300 bg-white text-sm font-mono-num text-slate-900 focus:outline-none focus:border-slate-900"
                      />
                    </div>
                    <button
                      type="submit"
                      className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      {otpSentCode ? 'Resend OTP' : 'Send OTP'}
                    </button>
                  </div>
                </div>
              </form>

              {otpSentCode && (
                <form onSubmit={handleVerifyOtp} className="space-y-4 pt-4 border-t border-slate-200">
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950 flex flex-wrap items-center justify-between gap-2">
                    <span>Offline SMS Verification Code:</span>
                    <strong className="font-mono-num text-base tracking-widest" data-testid="generated-otp">
                      {otpSentCode}
                    </strong>
                  </div>

                  <div>
                    <label htmlFor="onboard-otp" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Enter 6-Digit OTP
                    </label>
                    <input
                      id="onboard-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="Enter 6-digit code"
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full min-h-[46px] px-4 rounded-xl border border-slate-300 bg-white text-base font-mono-num tracking-[0.3em] text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#8A5D0F] text-white text-sm font-semibold hover:bg-[#734C0A] transition-colors"
                  >
                    Verify OTP & Continue
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {otpError && (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {otpError}
                </p>
              )}
            </section>
          )}

          {/* STEP 2: COMPANY PROFILE CREATION */}
          {step === 'PROFILE' && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#8A5D0F]">Mandatory Business Setup</p>
                <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
                  Create Company Profile & Security Mode
                </h1>
                <p className="text-sm text-slate-600">
                  These details appear on every printed Karigar Statement, Job Card, and PDF Workshop Report. You can edit them later in Profile.
                </p>
              </div>

              <form onSubmit={handleProfileSubmit} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="prof-company" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Company Name
                    </label>
                    <input
                      id="prof-company"
                      type="text"
                      required
                      placeholder="e.g. Zaveri Heritage Ornaments Pvt. Ltd."
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="prof-address" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Business Address
                    </label>
                    <textarea
                      id="prof-address"
                      required
                      rows={2}
                      placeholder="Workshop floor, building, bullion bazaar street, city, PIN"
                      value={businessAddress}
                      onChange={(e) => setBusinessAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="prof-mobile" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Verified Mobile Number
                    </label>
                    <input
                      id="prof-mobile"
                      type="tel"
                      readOnly
                      value={profile.mobileNumber}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-100 text-sm font-mono-num text-slate-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="prof-email" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="prof-email"
                      type="email"
                      required
                      placeholder="accounts@workshop.in"
                      value={emailAddress}
                      onChange={(e) => setEmailAddress(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>

                {/* Preferred App Security Mode */}
                <fieldset className="space-y-2.5 pt-2 border-t border-slate-200">
                  <legend className="text-sm font-semibold text-slate-900">
                    Preferred App Security Mode
                  </legend>
                  <p className="text-xs text-slate-600">
                    Choose your returning-user unlock method. A 4-digit PIN is always required as a secure fallback.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    {(
                      [
                        { id: 'PIN', label: '4-Digit PIN', icon: KeyRound },
                        { id: 'FINGERPRINT', label: 'Fingerprint', icon: Fingerprint },
                        { id: 'FACE', label: 'Face Recognition', icon: ScanFace },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => {
                      const active = securityMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSecurityMode(id)}
                          className={`min-h-[54px] px-3.5 py-3 rounded-xl border text-left flex items-center gap-3 transition-colors ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="w-5 h-5 shrink-0" />
                          <span className="text-sm font-medium whitespace-nowrap">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prof-pin" className="block text-sm font-medium text-slate-800 mb-1.5">
                      4-Digit PIN (Fallback & Lock)
                    </label>
                    <input
                      id="prof-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      placeholder="••••"
                      value={pinCode}
                      onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-base font-mono-num tracking-[0.35em] text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-confirm-pin" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Confirm 4-Digit PIN
                    </label>
                    <input
                      id="prof-confirm-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      placeholder="••••"
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-base font-mono-num tracking-[0.35em] text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>

                {profileError && (
                  <p role="alert" className="text-sm font-medium text-red-700">
                    {profileError}
                  </p>
                )}

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                >
                  Save Profile & Configure Master Settings
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </section>
          )}

          {/* STEP 3: INITIAL MASTER SETTINGS SETUP */}
          {step === 'SETTINGS' && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#8A5D0F]">Initial Master Settings</p>
                <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
                  Configure Item Names & Caratage Lists
                </h1>
                <p className="text-sm text-slate-600">
                  Review, add, edit, or delete the master jewellery items and purity standards used across Karigar Ledgers, Die Cutting, and Machining &amp; Enamel.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Master Item Names */}
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Item Names ({masterItems.length})
                  </h2>
                  <form onSubmit={handleAddItem} className="flex gap-2">
                    <label htmlFor="setup-new-item" className="sr-only">
                      New Item Name
                    </label>
                    <input
                      id="setup-new-item"
                      type="text"
                      placeholder="e.g. Mangalsutra"
                      value={newItemName}
                      onChange={(e) => setNewItemName(e.target.value)}
                      className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                    />
                    <button
                      type="submit"
                      aria-label="Add item name"
                      className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      Add
                    </button>
                  </form>
                  {itemError && <p className="text-xs text-red-700">{itemError}</p>}

                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
                    {masterItems.map((item) => (
                      <li key={item.id} className="px-3 py-2 flex items-center justify-between gap-2 text-sm">
                        {editingItemId === item.id ? (
                          <div className="flex-1 flex items-center gap-2">
                            <input
                              type="text"
                              aria-label={`Edit ${item.name}`}
                              value={editingItemName}
                              onChange={(e) => setEditingItemName(e.target.value)}
                              className="flex-1 px-2 py-1 rounded border border-slate-300 text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const err = onUpdateMasterItem(item.id, editingItemName);
                                if (!err) setEditingItemId(null);
                                else setItemError(err);
                              }}
                              className="px-2.5 py-1 rounded bg-slate-900 text-white text-xs"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="text-slate-800 truncate">{item.name}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit item ${item.name}`}
                                onClick={() => {
                                  setEditingItemId(item.id);
                                  setEditingItemName(item.name);
                                }}
                                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete item ${item.name}`}
                                onClick={() => onDeleteMasterItem(item.id)}
                                className="p-2 text-slate-400 hover:text-red-700 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Master Caratage / Purity Names */}
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Caratage / Purity ({masterCaratages.length})
                  </h2>
                  <form onSubmit={handleAddCarat} className="space-y-2">
                    <div className="flex gap-2">
                      <label htmlFor="setup-new-carat" className="sr-only">
                        New Caratage Name
                      </label>
                      <input
                        id="setup-new-carat"
                        type="text"
                        placeholder="e.g. 20K Gold"
                        value={newCaratName}
                        onChange={(e) => setNewCaratName(e.target.value)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                      />
                      <select
                        aria-label="Caratage metal type"
                        value={newCaratMetal}
                        onChange={(e) => setNewCaratMetal(e.target.value as MetalType)}
                        className="min-h-[44px] px-2.5 rounded-xl border border-slate-300 text-xs font-medium bg-white"
                      >
                        <option value="GOLD">Gold</option>
                        <option value="SILVER">Silver</option>
                      </select>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="0.1"
                        min="1"
                        max="100"
                        aria-label="Purity percentage"
                        placeholder="Purity %"
                        value={newCaratPurity}
                        onChange={(e) => setNewCaratPurity(e.target.value)}
                        className="w-28 min-h-[40px] px-3 rounded-xl border border-slate-300 text-sm font-mono-num"
                      />
                      <button
                        type="submit"
                        className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 inline-flex items-center justify-center gap-1"
                      >
                        <Plus className="w-4 h-4" />
                        Add Purity
                      </button>
                    </div>
                  </form>
                  {caratError && <p className="text-xs text-red-700">{caratError}</p>}

                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
                    {masterCaratages.map((c) => (
                      <li key={c.id} className="px-3 py-2 flex items-center justify-between gap-2 text-sm">
                        {editingCaratId === c.id ? (
                          <div className="flex-1 flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              aria-label={`Edit ${c.name}`}
                              value={editingCaratName}
                              onChange={(e) => setEditingCaratName(e.target.value)}
                              className="flex-1 min-w-[90px] px-2 py-1 rounded border border-slate-300 text-xs"
                            />
                            <select
                              aria-label="Edit caratage metal"
                              value={editingCaratMetal}
                              onChange={(e) => setEditingCaratMetal(e.target.value as MetalType)}
                              className="px-1.5 py-1 rounded border border-slate-300 text-xs"
                            >
                              <option value="GOLD">Gold</option>
                              <option value="SILVER">Silver</option>
                            </select>
                            <input
                              type="number"
                              step="0.1"
                              value={editingCaratPurity}
                              onChange={(e) => setEditingCaratPurity(e.target.value)}
                              className="w-16 px-1.5 py-1 rounded border border-slate-300 text-xs font-mono-num"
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
                              className="px-2 py-1 rounded bg-slate-900 text-white text-xs"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0">
                              <span className="text-slate-900 font-medium">{c.name}</span>
                              <span className="text-xs text-slate-500 ml-1.5">
                                · {c.metalType === 'GOLD' ? 'Gold' : 'Silver'} · {c.purityPercent}%
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit caratage ${c.name}`}
                                onClick={() => {
                                  setEditingCaratId(c.id);
                                  setEditingCaratName(c.name);
                                  setEditingCaratMetal(c.metalType);
                                  setEditingCaratPurity(String(c.purityPercent));
                                }}
                                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete caratage ${c.name}`}
                                onClick={() => onDeleteMasterCaratage(c.id)}
                                className="p-2 text-slate-400 hover:text-red-700 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-4">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSampleData}
                    onChange={(e) => setIncludeSampleData(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>Pre-load sample karigar WIP jobs, die cutting, and machining &amp; enamel entries</span>
                </label>

                <button
                  type="button"
                  disabled={masterItems.length === 0 || masterCaratages.length === 0}
                  onClick={() => onCompleteOnboarding(includeSampleData)}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#8A5D0F] text-white text-sm font-semibold hover:bg-[#734C0A] disabled:opacity-50 transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Complete Setup & Open Dashboard
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
