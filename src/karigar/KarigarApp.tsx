import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCircle2,
  Cloud,
  Download,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  PackagePlus,
  Scale,
  Send,
  ShieldCheck,
  UserCircle2,
  XCircle,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { MetalType } from '../types/models';
import type { KarigarAccountSync, KarigarHubState, MaterialDispatchRecord } from '../types/karigarSync';
import {
  buildKarigarBackupEnvelope,
  buildMailtoLink,
  calculateWeightDiscrepancy,
  normalizeLoginPhone,
} from '../lib/karigarSyncLogic';
import {
  authenticateKarigarWithOtp,
  getNotificationPermissionStatus,
  loadLocalHubState,
  markAllNotificationsRead,
  requestBrowserNotifications,
  respondToMaterialDispatch,
  submitKarigarReturn,
  submitMaterialDemand,
  subscribeKarigarCloudListeners,
  subscribeLocalHubChanges,
  triggerDeviceNotification,
  updateKarigarSelfProfile,
} from '../lib/karigarSyncService';
import {
  signInWithGoogleForSync,
  signOutCloudSync,
  subscribeFirebaseAuth,
} from '../lib/firebase';
import {
  formatWeight,
  getTodayIsoDate,
  isValidDecimalWeightInput,
  parseWeightInput,
} from '../lib/precision';
import { Avatar } from '../components/Avatar';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { OfflineIndicator } from '../components/OfflineIndicator';

type KarigarTab = 'INCOMING' | 'SEND_ITEM' | 'DEMAND' | 'PROFILE';

interface KarigarSession {
  karigarId: string;
  ownerUid: string;
  karigarUid: string;
  mobileNumber: string;
  mode: 'CLOUD' | 'LOCAL';
}

const SESSION_STORAGE_KEY = 'karatledger_karigar_session_v1';

function getInitialPhoneFromQuery(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return params.get('phone') || '';
}

function loadSavedSession(): KarigarSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<KarigarSession>;
    if (parsed.karigarId && parsed.ownerUid && parsed.mobileNumber) {
      return parsed as KarigarSession;
    }
  } catch {
    // ignore
  }
  return null;
}

export function KarigarApp() {
  const [hub, setHub] = useState<KarigarHubState>(() => loadLocalHubState());
  const [session, setSession] = useState<KarigarSession | null>(() => loadSavedSession());
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [tab, setTab] = useState<KarigarTab>('INCOMING');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getNotificationPermissionStatus(),
  );

  // Login Form State
  const [loginPhone, setLoginPhone] = useState<string>(() => getInitialPhoneFromQuery());
  const [loginOtp, setLoginOtp] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  // Dispatch inline action state (Weight Diff or Reject)
  const [activeActionDispatchId, setActiveActionDispatchId] = useState<string | null>(null);
  const [activeActionKind, setActiveActionKind] = useState<'DIFF' | 'REJECT' | null>(null);
  const [observedWeightInput, setObservedWeightInput] = useState('');
  const [responseNoteInput, setResponseNoteInput] = useState('');

  // Send Item (Return to Owner) Form State
  const [retMetal, setRetMetal] = useState<MetalType>('GOLD');
  const [retItemName, setRetItemName] = useState('Ring');
  const [retCarat, setRetCarat] = useState('22K (916)');
  const [retWeight, setRetWeight] = useState('');
  const [retWastage, setRetWastage] = useState('');
  const [retNotes, setRetNotes] = useState('');
  const [retError, setRetError] = useState<string | null>(null);

  // Material Demand Form State
  const [dmdMetal, setDmdMetal] = useState<MetalType>('GOLD');
  const [dmdItemName, setDmdItemName] = useState('Raw Gold');
  const [dmdOrnament, setDmdOrnament] = useState('');
  const [dmdCarat, setDmdCarat] = useState('22K (916)');
  const [dmdWeight, setDmdWeight] = useState('');
  const [dmdNotes, setDmdNotes] = useState('');
  const [dmdError, setDmdError] = useState<string | null>(null);

  // Profile / Contact Setup Form State (Only address, WhatsApp, Email editable!)
  const [editAddress, setEditAddress] = useState('');
  const [editWhatsApp, setEditWhatsApp] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [contactPromptWhatsApp, setContactPromptWhatsApp] = useState('');
  const [contactPromptEmail, setContactPromptEmail] = useState('');

  // Toast Feedback
  const [toast, setToast] = useState<string | null>(null);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());

  // Subscribe to Firebase Auth
  useEffect(() => {
    return subscribeFirebaseAuth((u) => setCloudUser(u));
  }, []);

  // Subscribe to real-time local cross-tab / shared-device hub changes
  useEffect(() => {
    return subscribeLocalHubChanges((next) => setHub(next));
  }, []);

  // Subscribe to live Firestore Cloud listeners when authenticated in cloud mode
  useEffect(() => {
    if (!session || session.mode !== 'CLOUD' || !cloudUser?.emailVerified) return;
    return subscribeKarigarCloudListeners(
      session.ownerUid,
      session.karigarId,
      cloudUser.uid,
      (merged) => setHub(merged),
    );
  }, [session, cloudUser]);

  const currentKarigar: KarigarAccountSync | null = useMemo(() => {
    if (!session) return null;
    return (
      hub.karigars.find((k) => k.karigarId === session.karigarId) ||
      hub.karigars.find(
        (k) => normalizeLoginPhone(k.mobileNumber) === normalizeLoginPhone(session.mobileNumber),
      ) ||
      null
    );
  }, [hub.karigars, session]);

  // Sync editable profile fields when karigar profile loads/updates
  useEffect(() => {
    if (!currentKarigar) return;
    setEditAddress(currentKarigar.address);
    setEditWhatsApp(currentKarigar.whatsappNumber);
    setEditEmail(currentKarigar.emailId);
    setContactPromptWhatsApp(currentKarigar.whatsappNumber);
    setContactPromptEmail(currentKarigar.emailId);
  }, [
    currentKarigar?.karigarId,
    currentKarigar?.address,
    currentKarigar?.whatsappNumber,
    currentKarigar?.emailId,
  ]);

  // Sync default caratage options from workshop catalog
  const availableReturnCarats = useMemo(
    () => (retMetal === 'GOLD' ? hub.catalog.goldCarats : hub.catalog.silverCarats),
    [hub.catalog, retMetal],
  );
  const availableDemandCarats = useMemo(
    () => (dmdMetal === 'GOLD' ? hub.catalog.goldCarats : hub.catalog.silverCarats),
    [hub.catalog, dmdMetal],
  );

  const myDispatches = useMemo(
    () =>
      currentKarigar
        ? hub.dispatches.filter((d) => d.karigarId === currentKarigar.karigarId)
        : [],
    [hub.dispatches, currentKarigar],
  );

  const myReturns = useMemo(
    () =>
      currentKarigar
        ? hub.returns.filter((r) => r.karigarId === currentKarigar.karigarId)
        : [],
    [hub.returns, currentKarigar],
  );

  const myDemands = useMemo(
    () =>
      currentKarigar
        ? hub.demands.filter((d) => d.karigarId === currentKarigar.karigarId)
        : [],
    [hub.demands, currentKarigar],
  );

  const myNotifications = useMemo(
    () =>
      currentKarigar
        ? hub.notifications.filter(
            (n) => n.recipientRole === 'KARIGAR' && n.karigarId === currentKarigar.karigarId,
          )
        : [],
    [hub.notifications, currentKarigar],
  );

  const pendingDispatchCount = useMemo(
    () => myDispatches.filter((d) => d.status === 'PENDING_ACCEPTANCE').length,
    [myDispatches],
  );

  const unreadNotifCount = useMemo(
    () => myNotifications.filter((n) => !n.read).length,
    [myNotifications],
  );

  // Fire native browser/phone notifications for new incoming karigar alerts
  useEffect(() => {
    if (!currentKarigar) return;
    if (seenNotifIdsRef.current.size === 0) {
      for (const n of myNotifications) seenNotifIdsRef.current.add(n.notifId);
      return;
    }
    for (const n of myNotifications) {
      if (!seenNotifIdsRef.current.has(n.notifId)) {
        seenNotifIdsRef.current.add(n.notifId);
        if (!n.read) {
          triggerDeviceNotification(n.title, n.body, n.notifId);
          setToast(n.title);
        }
      }
    }
  }, [myNotifications, currentKarigar]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginBusy(true);
    try {
      const result = await authenticateKarigarWithOtp(loginPhone, loginOtp);
      if (!result.ok) {
        setLoginError(result.error);
        return;
      }
      const nextSession: KarigarSession = {
        karigarId: result.karigar.karigarId,
        ownerUid: result.karigar.ownerUid,
        karigarUid: result.karigar.karigarUid,
        mobileNumber: result.karigar.mobileNumber,
        mode: result.mode,
      };
      setSession(nextSession);
      setHub(loadLocalHubState());
      try {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
      } catch {
        // ignore
      }
      setLoginOtp('');
      showToast(`Signed in as ${result.karigar.name}`);
    } finally {
      setLoginBusy(false);
    }
  };

  const handleConnectGoogleForCloud = async () => {
    setLoginError(null);
    try {
      await signInWithGoogleForSync();
      showToast('Google Cloud Sync connected. Enter Phone Number & Owner OTP to bind.');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Google Sign-In cancelled.');
    }
  };

  const handleSignOut = async () => {
    setSession(null);
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (cloudUser) {
      await signOutCloudSync().catch(() => {});
    }
  };

  const handleAcceptDispatch = async (dispatch: MaterialDispatchRecord) => {
    await respondToMaterialDispatch({
      dispatch,
      action: 'ACCEPTED',
      observedWeight: dispatch.issuedWeight,
      note: 'Weight and carat verified & accepted.',
    });
    setHub(loadLocalHubState());
    showToast(`Accepted ${formatWeight(dispatch.issuedWeight)} (${dispatch.carat}) — Owner notified.`);
  };

  const handleSubmitDispatchAction = async (dispatch: MaterialDispatchRecord) => {
    if (activeActionKind === 'DIFF') {
      const obs = parseWeightInput(observedWeightInput);
      if (obs === null || obs <= 0) {
        showToast('Enter the actual weight measured on your scale (> 0 g).');
        return;
      }
      await respondToMaterialDispatch({
        dispatch,
        action: 'WEIGHT_DIFF_REQUESTED',
        observedWeight: obs,
        note: responseNoteInput.trim() || `Measured ${formatWeight(obs)} on karigar scale`,
      });
      setActiveActionDispatchId(null);
      setActiveActionKind(null);
      setObservedWeightInput('');
      setResponseNoteInput('');
      setHub(loadLocalHubState());
      showToast('Weight difference request sent to workshop owner.');
    } else if (activeActionKind === 'REJECT') {
      if (!responseNoteInput.trim()) {
        showToast('Please enter a reason for rejecting this material.');
        return;
      }
      await respondToMaterialDispatch({
        dispatch,
        action: 'REJECTED',
        note: responseNoteInput.trim(),
      });
      setActiveActionDispatchId(null);
      setActiveActionKind(null);
      setResponseNoteInput('');
      setHub(loadLocalHubState());
      showToast('Material rejected — Owner notified.');
    }
  };

  const handleSubmitReturnForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentKarigar) return;
    setRetError(null);
    if (!retItemName.trim()) {
      setRetError('Enter the ornament or item name.');
      return;
    }
    if (!retCarat.trim()) {
      setRetError('Select the caratage.');
      return;
    }
    const w = parseWeightInput(retWeight);
    if (w === null || w <= 0) {
      setRetError('Enter a valid item weight (> 0 g, up to 3 decimals).');
      return;
    }
    const wastage = retWastage.trim() === '' ? 0 : parseWeightInput(retWastage);
    if (wastage === null || wastage < 0) {
      setRetError('Enter a valid wastage charge (>= 0 g, up to 3 decimals).');
      return;
    }

    await submitKarigarReturn({
      karigar: currentKarigar,
      metalType: retMetal,
      itemName: retItemName,
      carat: retCarat,
      weight: w,
      wastage,
      notes: retNotes,
    });
    setRetWeight('');
    setRetWastage('');
    setRetNotes('');
    setHub(loadLocalHubState());
    showToast(`Sent ${retItemName} (${formatWeight(w)}, wastage ${formatWeight(wastage)}) to Owner for verification.`);
  };

  const handleSubmitDemandForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentKarigar) return;
    setDmdError(null);
    const w = parseWeightInput(dmdWeight);
    if (w === null || w <= 0) {
      setDmdError('Enter the required weight (> 0 g, up to 3 decimals).');
      return;
    }
    if (!dmdCarat.trim()) {
      setDmdError('Select the caratage.');
      return;
    }

    await submitMaterialDemand({
      karigar: currentKarigar,
      metalType: dmdMetal,
      itemName: dmdItemName.trim() || (dmdMetal === 'GOLD' ? 'Raw Gold' : 'Raw Silver'),
      ornamentName: dmdOrnament,
      carat: dmdCarat,
      requestedWeight: w,
      notes: dmdNotes,
    });
    setDmdWeight('');
    setDmdOrnament('');
    setDmdNotes('');
    setHub(loadLocalHubState());
    showToast(`Material demand for ${formatWeight(w)} ${dmdCarat} sent to Owner.`);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentKarigar) return;
    if (!editAddress.trim()) {
      showToast('Address cannot be empty.');
      return;
    }
    await updateKarigarSelfProfile(currentKarigar, {
      address: editAddress,
      whatsappNumber: editWhatsApp,
      emailId: editEmail,
    });
    setHub(loadLocalHubState());
    showToast('Address, WhatsApp number & Email ID saved.');
  };

  const handleSaveAlertContactsPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentKarigar) return;
    if (!contactPromptWhatsApp.trim() && !contactPromptEmail.trim()) {
      showToast('Enter your WhatsApp number or Email ID to save.');
      return;
    }
    await updateKarigarSelfProfile(currentKarigar, {
      whatsappNumber: contactPromptWhatsApp,
      emailId: contactPromptEmail,
    });
    setHub(loadLocalHubState());
    showToast('WhatsApp & Email notification contacts saved.');
  };

  const handleDownloadKarigarBackup = () => {
    if (!currentKarigar) return;
    const envelope = buildKarigarBackupEnvelope(
      currentKarigar,
      myDispatches,
      myReturns,
      myDemands,
    );
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `karigar-backup-${normalizeLoginPhone(currentKarigar.mobileNumber)}-${getTodayIsoDate()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Karigar data backup (.json) downloaded.');
  };

  // --- SCREEN 1: KARIGAR LOGIN SCREEN (Phone Number + Owner OTP) ---
  if (!session || !currentKarigar) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex flex-col justify-between p-4">
        <OfflineIndicator />
        <div className="w-full max-w-md mx-auto pt-4 sm:pt-10 space-y-5">
          {/* App Brand + Install CTA */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#8A5D0F] flex items-center justify-center shadow-sm">
                <Scale className="w-5 h-5 text-[#FFF8EB]" />
              </div>
              <div>
                <h1 className="font-display text-lg font-bold text-slate-950 leading-tight">
                  KaratLedger Karigar
                </h1>
                <p className="text-[11px] font-medium text-slate-500">
                  Goldsmith Companion App
                </p>
              </div>
            </div>
            <PWAInstallButton appName="KarigarApp" compact alwaysShowGuideFallback />
          </div>

          {/* Login Form Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5">
            <div>
              <h2 className="text-xl font-bold text-slate-950">Karigar Sign In</h2>
              <p className="text-xs text-slate-600 mt-1">
                Enter your registered phone number (Login ID) and the 6-digit OTP provided by your workshop owner via SMS or WhatsApp.
              </p>
            </div>

            {loginError && (
              <p
                role="alert"
                data-testid="karigar-login-error"
                className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
              >
                {loginError}
              </p>
            )}

            <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="karigar-login-phone"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Login ID (Registered Phone Number)
                </label>
                <input
                  id="karigar-login-phone"
                  type="tel"
                  required
                  placeholder="10-digit mobile number"
                  value={loginPhone}
                  onChange={(e) => setLoginPhone(e.target.value)}
                  data-testid="karigar-login-phone"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-base focus:outline-none focus:border-[#8A5D0F]"
                />
              </div>

              <div>
                <label
                  htmlFor="karigar-login-otp"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Owner-Provided 6-Digit OTP
                </label>
                <input
                  id="karigar-login-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="Enter 6-digit OTP"
                  value={loginOtp}
                  onChange={(e) => setLoginOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  data-testid="karigar-login-otp"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 font-mono-num text-xl tracking-[0.25em] focus:outline-none focus:border-[#8A5D0F]"
                />
              </div>

              <button
                type="submit"
                disabled={loginBusy}
                data-testid="karigar-login-submit"
                className="w-full min-h-[48px] rounded-xl bg-[#8A5D0F] text-white text-sm font-bold hover:bg-[#734C0B] disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                {loginBusy ? 'Verifying OTP...' : 'Sign In with Phone & OTP'}
              </button>
            </form>

            {/* Cross-Device Cloud Link Option */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <p className="text-[11px] font-medium text-slate-500">
                Using a separate phone from the workshop? Connect Google Cloud Sync first so your OTP links live across devices:
              </p>
              <button
                type="button"
                onClick={() => void handleConnectGoogleForCloud()}
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100 flex items-center justify-center gap-2"
              >
                <Cloud className="w-4 h-4 text-[#8A5D0F]" />
                {cloudUser ? `Cloud Linked: ${cloudUser.email}` : 'Connect Google Cloud Sync'}
              </button>
            </div>
          </div>

          {/* Security Trust Note */}
          <div className="flex items-start gap-2.5 px-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p>
              Private artisan view: you only see materials issued to you, your own returned items, and your material demands.
            </p>
          </div>
        </div>

        <footer className="text-center text-[11px] text-slate-400 py-4">
          KaratLedger Karigar Companion PWA
        </footer>
      </div>
    );
  }

  const needsContactSetup = !currentKarigar.whatsappNumber.trim() || !currentKarigar.emailId.trim();
  const backupEmailLink = currentKarigar.emailId
    ? buildMailtoLink(
        currentKarigar.emailId,
        `KaratLedger Karigar Backup (${currentKarigar.name} - ${getTodayIsoDate()})`,
        [
          `Karigar: ${currentKarigar.name} (${currentKarigar.mobileNumber})`,
          `Workshop: ${currentKarigar.companyName || hub.companyName}`,
          `Export Date: ${getTodayIsoDate()}`,
          ``,
          `Material Dispatches (${myDispatches.length}):`,
          ...myDispatches.map(
            (d) =>
              `- ${d.transactionDate} | ${d.transactionId} | ${d.metalType} ${d.carat} | ${d.itemName} | ${formatWeight(d.issuedWeight)} | ${d.status}`,
          ),
          ``,
          `Returned Items (${myReturns.length}):`,
          ...myReturns.map(
            (r) =>
              `- ${r.createdAt.slice(0, 10)} | ${r.metalType} ${r.carat} | ${r.itemName} | Wt ${formatWeight(r.ownerVerifiedWeight || r.karigarWeight)} | Wastage ${formatWeight(r.status === 'VERIFIED_ACCEPTED' ? r.ownerVerifiedWastage : r.karigarWastage)} | ${r.status}`,
          ),
          ``,
          `Material Demands (${myDemands.length}):`,
          ...myDemands.map(
            (m) =>
              `- ${m.createdAt.slice(0, 10)} | ${m.metalType} ${m.carat} | ${formatWeight(m.requestedWeight)} | ${m.status}`,
          ),
        ].join('\n'),
      )
    : '';

  // --- SCREEN 2: AUTHENTICATED KARIGAR COMPANION APP ---
  return (
    <div className="min-h-screen bg-[#F6F7F9] pb-24">
      <OfflineIndicator />

      {/* Compact Sticky Mobile Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-2.5">
        <div className="max-w-md mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar src={currentKarigar.photoDataUrl || null} name={currentKarigar.name} size="sm" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-950 truncate" data-testid="karigar-header-name">
                {currentKarigar.name}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {currentKarigar.companyName || hub.companyName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton appName="App" compact alwaysShowGuideFallback />
            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                aria-label="Enable phone notifications"
                onClick={() => void requestBrowserNotifications().then(setNotifPermission)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-800"
              >
                <BellRing className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        {/* Live Toast Feedback */}
        {toast && (
          <div
            role="status"
            data-testid="karigar-toast"
            className="rounded-xl bg-slate-900 text-white px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 shadow-lg"
          >
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-amber-300 font-semibold shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Unread Live Notifications Banner */}
        {unreadNotifCount > 0 && (
          <div
            data-testid="karigar-unread-alerts-banner"
            className="rounded-2xl border border-[#DFC07A] bg-[#FFFBF0] p-3.5 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#7A520D]">
                <Bell className="w-4 h-4" />
                {unreadNotifCount} New Workshop {unreadNotifCount === 1 ? 'Notification' : 'Notifications'}
              </div>
              <button
                type="button"
                onClick={() => {
                  void markAllNotificationsRead('KARIGAR', currentKarigar.karigarId);
                  setHub(loadLocalHubState());
                }}
                className="text-[11px] font-semibold text-[#7A520D] underline"
              >
                Mark read
              </button>
            </div>
            {myNotifications
              .filter((n) => !n.read)
              .slice(0, 2)
              .map((n) => (
                <div key={n.notifId} className="text-xs text-slate-800 bg-white/80 rounded-lg px-3 py-2 border border-[#F0DCA8]">
                  <p className="font-semibold text-slate-950">{n.title}</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">{n.body}</p>
                </div>
              ))}
          </div>
        )}

        {/* Separate Prompt for WhatsApp Number & Email ID (Transaction Alerts + Karigar Backup) */}
        {needsContactSetup && tab === 'INCOMING' && (
          <form
            onSubmit={(e) => void handleSaveAlertContactsPrompt(e)}
            data-testid="karigar-contact-setup-card"
            className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3"
          >
            <div>
              <p className="text-xs font-bold text-emerald-950">
                Add WhatsApp &amp; Email for Alerts &amp; Data Backup
              </p>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                Enter your WhatsApp number for transaction notifications and your Email ID for alerts &amp; backup of your records.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label htmlFor="prompt-wa" className="block text-[11px] font-semibold text-emerald-950 mb-1">
                  WhatsApp Number (Transaction Alerts)
                </label>
                <input
                  id="prompt-wa"
                  type="tel"
                  placeholder="e.g. 9820112233"
                  value={contactPromptWhatsApp}
                  onChange={(e) => setContactPromptWhatsApp(e.target.value)}
                  data-testid="karigar-prompt-whatsapp"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-emerald-300 bg-white font-mono-num text-sm"
                />
              </div>
              <div>
                <label htmlFor="prompt-email" className="block text-[11px] font-semibold text-emerald-950 mb-1">
                  Email ID (Notifications &amp; Backup)
                </label>
                <input
                  id="prompt-email"
                  type="email"
                  placeholder="yourname@email.com"
                  value={contactPromptEmail}
                  onChange={(e) => setContactPromptEmail(e.target.value)}
                  data-testid="karigar-prompt-email"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-emerald-300 bg-white text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              data-testid="karigar-prompt-save-btn"
              className="w-full min-h-[40px] rounded-xl bg-emerald-800 text-white text-xs font-bold hover:bg-emerald-900"
            >
              Save WhatsApp &amp; Email
            </button>
          </form>
        )}

        {/* TAB 1: INCOMING MATERIAL ISSUED BY OWNER */}
        {tab === 'INCOMING' && (
          <section className="space-y-3" aria-label="Incoming issued material">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-950">Issued Material Verification</h2>
              <span className="text-xs font-mono-num text-slate-500">
                {pendingDispatchCount} pending
              </span>
            </div>

            {myDispatches.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-7 text-center space-y-1.5">
                <Inbox className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-slate-800">No material issued yet</p>
                <p className="text-xs text-slate-500">
                  When the workshop issues gold or silver to you, it will appear here for weight &amp; carat verification.
                </p>
              </div>
            ) : (
              myDispatches.map((d) => {
                const isPending = d.status === 'PENDING_ACCEPTANCE';
                const isActionOpen = activeActionDispatchId === d.dispatchId;
                const parsedObs = parseWeightInput(observedWeightInput);
                const liveDiff =
                  parsedObs !== null ? calculateWeightDiscrepancy(d.issuedWeight, parsedObs) : null;

                return (
                  <div
                    key={d.dispatchId}
                    data-testid={`karigar-dispatch-card-${d.dispatchId}`}
                    className={`bg-white rounded-2xl border p-4 space-y-3 ${
                      isPending ? 'border-[#D4B06A] shadow-sm' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              d.metalType === 'GOLD'
                                ? 'bg-[#FFF3D6] text-[#7A520D]'
                                : 'bg-slate-200 text-slate-800'
                            }`}
                          >
                            {d.metalType}
                          </span>
                          <span className="text-xs font-bold text-slate-900">{d.carat}</span>
                          <span className="text-[11px] font-mono-num text-slate-400">
                            {d.transactionId}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-950 mt-1">
                          {d.itemName}
                          {d.ornamentName ? ` — For ${d.ornamentName}` : ''}
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Issued {d.transactionDate}
                          {d.notes ? ` · ${d.notes}` : ''}
                        </p>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        <p className="text-[10px] text-slate-500">Issued Weight</p>
                        <p className="text-base font-bold text-slate-950">
                          {formatWeight(d.issuedWeight)}
                        </p>
                      </div>
                    </div>

                    {isPending ? (
                      <div className="space-y-2.5 pt-2 border-t border-slate-100">
                        <p className="text-[11px] font-medium text-slate-600">
                          Check physical weight &amp; carat before confirming:
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => void handleAcceptDispatch(d)}
                            data-testid={`karigar-accept-dispatch-${d.dispatchId}`}
                            className="min-h-[42px] px-2 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 flex items-center justify-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveActionDispatchId(d.dispatchId);
                              setActiveActionKind('DIFF');
                              setObservedWeightInput(d.issuedWeight.toFixed(3));
                              setResponseNoteInput('');
                            }}
                            data-testid={`karigar-diff-dispatch-${d.dispatchId}`}
                            className="min-h-[42px] px-2 py-2 rounded-xl border border-amber-400 bg-amber-50 text-amber-950 text-xs font-bold hover:bg-amber-100 flex items-center justify-center gap-1"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            Wt Diff
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveActionDispatchId(d.dispatchId);
                              setActiveActionKind('REJECT');
                              setResponseNoteInput('');
                            }}
                            data-testid={`karigar-reject-dispatch-${d.dispatchId}`}
                            className="min-h-[42px] px-2 py-2 rounded-xl border border-red-300 bg-red-50 text-red-800 text-xs font-bold hover:bg-red-100 flex items-center justify-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            Reject
                          </button>
                        </div>

                        {isActionOpen && activeActionKind === 'DIFF' && (
                          <div className="rounded-xl border border-amber-300 bg-[#FFFDF7] p-3 space-y-2.5">
                            <p className="text-xs font-bold text-amber-950">
                              Request Weight Difference
                            </p>
                            <div>
                              <label
                                htmlFor={`obs-wt-${d.dispatchId}`}
                                className="block text-[11px] font-medium text-slate-600 mb-1"
                              >
                                Actual Measured Weight on Your Scale (g)
                              </label>
                              <input
                                id={`obs-wt-${d.dispatchId}`}
                                type="text"
                                inputMode="decimal"
                                value={observedWeightInput}
                                onChange={(e) => {
                                  if (isValidDecimalWeightInput(e.target.value)) {
                                    setObservedWeightInput(e.target.value);
                                  }
                                }}
                                data-testid={`karigar-observed-weight-${d.dispatchId}`}
                                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white font-mono-num text-sm"
                              />
                              {liveDiff !== null && (
                                <p className="text-[11px] font-mono-num font-semibold text-amber-900 mt-1">
                                  Difference (Issued − Measured): {formatWeight(liveDiff)}
                                </p>
                              )}
                            </div>
                            <input
                              type="text"
                              placeholder="Note to owner (e.g., short by 0.250 g on scale)"
                              value={responseNoteInput}
                              onChange={(e) => setResponseNoteInput(e.target.value)}
                              data-testid={`karigar-diff-note-${d.dispatchId}`}
                              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveActionDispatchId(null)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSubmitDispatchAction(d)}
                                data-testid={`karigar-submit-diff-${d.dispatchId}`}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-700 text-white text-xs font-bold"
                              >
                                Send Weight Difference
                              </button>
                            </div>
                          </div>
                        )}

                        {isActionOpen && activeActionKind === 'REJECT' && (
                          <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 space-y-2.5">
                            <p className="text-xs font-bold text-red-900">Reject Material</p>
                            <input
                              type="text"
                              placeholder="Reason (e.g., wrong caratage or weight mismatch)"
                              value={responseNoteInput}
                              onChange={(e) => setResponseNoteInput(e.target.value)}
                              data-testid={`karigar-reject-note-${d.dispatchId}`}
                              className="w-full min-h-[40px] px-3 rounded-xl border border-red-300 bg-white text-xs"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveActionDispatchId(null)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSubmitDispatchAction(d)}
                                data-testid={`karigar-confirm-reject-${d.dispatchId}`}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-700 text-white text-xs font-bold"
                              >
                                Confirm Reject
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`px-2 py-0.5 rounded-md font-semibold ${
                            d.status === 'ACCEPTED' || d.status === 'WEIGHT_ADJUSTED'
                              ? 'bg-emerald-100 text-emerald-900'
                              : d.status === 'WEIGHT_DIFF_REQUESTED'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {d.status === 'ACCEPTED'
                            ? 'Accepted'
                            : d.status === 'WEIGHT_DIFF_REQUESTED'
                              ? `Weight Diff Sent (${formatWeight(d.karigarObservedWeight)})`
                              : d.status === 'WEIGHT_ADJUSTED'
                                ? `Weight Adjusted to ${formatWeight(d.issuedWeight)}`
                                : 'Rejected'}
                        </span>
                        {d.ownerResolutionNote && (
                          <span className="text-[11px] text-slate-600">
                            Owner: {d.ownerResolutionNote}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>
        )}

        {/* TAB 2: SEND ITEM / MATERIAL BACK TO OWNER (with Caratage, Weight & Wastage) */}
        {tab === 'SEND_ITEM' && (
          <section className="space-y-4" aria-label="Send item or material to owner">
            <form
              onSubmit={(e) => void handleSubmitReturnForm(e)}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5"
            >
              <div>
                <h2 className="text-base font-bold text-slate-950">Send Item / Material to Owner</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Owner receives a live alert and verifies weight &amp; wastage before accepting.
                </p>
              </div>

              {retError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {retError}
                </p>
              )}

              {/* Metal Selector */}
              <div className="grid grid-cols-2 gap-2">
                {(['GOLD', 'SILVER'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setRetMetal(m);
                      const list = m === 'GOLD' ? hub.catalog.goldCarats : hub.catalog.silverCarats;
                      if (list[0]) setRetCarat(list[0]);
                    }}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                      retMetal === m
                        ? m === 'GOLD'
                          ? 'bg-[#8A5D0F] border-[#8A5D0F] text-white'
                          : 'bg-slate-800 border-slate-800 text-white'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {m === 'GOLD' ? 'Gold' : 'Silver'}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="ret-item" className="block text-xs font-semibold text-slate-700 mb-1">
                  Item / Ornament Name
                </label>
                <input
                  id="ret-item"
                  list="karigar-items-datalist"
                  type="text"
                  required
                  placeholder="e.g. Ring, Bridal Necklace, Scrap"
                  value={retItemName}
                  onChange={(e) => setRetItemName(e.target.value)}
                  data-testid="karigar-return-item"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                />
                <datalist id="karigar-items-datalist">
                  {hub.catalog.items.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="ret-carat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Caratage / Purity
                </label>
                <select
                  id="ret-carat"
                  value={retCarat}
                  onChange={(e) => setRetCarat(e.target.value)}
                  data-testid="karigar-return-carat"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                >
                  {availableReturnCarats.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ret-weight" className="block text-xs font-semibold text-slate-700 mb-1">
                    Weight (g)
                  </label>
                  <input
                    id="ret-weight"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.000"
                    value={retWeight}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) setRetWeight(e.target.value);
                    }}
                    data-testid="karigar-return-weight"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="ret-wastage" className="block text-xs font-semibold text-slate-700 mb-1">
                    Wastage Charged (g)
                  </label>
                  <input
                    id="ret-wastage"
                    type="text"
                    inputMode="decimal"
                    placeholder="0.000"
                    value={retWastage}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) setRetWastage(e.target.value);
                    }}
                    data-testid="karigar-return-wastage"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ret-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  id="ret-notes"
                  type="text"
                  placeholder="e.g., Finished polish & ready for check"
                  value={retNotes}
                  onChange={(e) => setRetNotes(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <button
                type="submit"
                data-testid="karigar-return-submit"
                className="w-full min-h-[46px] rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 flex items-center justify-center gap-2"
              >
                <Send className="w-4 h-4" />
                Send to Owner for Verification
              </button>
            </form>

            {/* Recent Returns History */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Sent Items History ({myReturns.length})
              </h3>
              {myReturns.length === 0 ? (
                <p className="text-xs text-slate-500 bg-white rounded-xl border border-slate-200 p-4 text-center">
                  No items sent to owner yet.
                </p>
              ) : (
                myReturns.map((r) => (
                  <div
                    key={r.returnId}
                    data-testid={`karigar-return-history-${r.returnId}`}
                    className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-slate-950">
                        {r.itemName} · {r.metalType} {r.carat}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          r.status === 'VERIFIED_ACCEPTED'
                            ? 'bg-emerald-100 text-emerald-900'
                            : r.status === 'REJECTED'
                              ? 'bg-red-100 text-red-900'
                              : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {r.status === 'PENDING_OWNER_VERIFICATION'
                          ? 'Awaiting Owner'
                          : r.status === 'VERIFIED_ACCEPTED'
                            ? 'Accepted'
                            : 'Rejected'}
                      </span>
                    </div>
                    <p className="text-xs font-mono-num text-slate-600">
                      Sent: Wt {formatWeight(r.karigarWeight)} · Wastage {formatWeight(r.karigarWastage)}
                    </p>
                    {r.status === 'VERIFIED_ACCEPTED' && (
                      <p className="text-xs font-mono-num font-semibold text-emerald-800">
                        Owner Verified: Wt {formatWeight(r.ownerVerifiedWeight)} · Final Wastage{' '}
                        {formatWeight(r.ownerVerifiedWastage)}
                      </p>
                    )}
                    {r.ownerNotes && (
                      <p className="text-[11px] text-slate-500">Owner Note: {r.ownerNotes}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* TAB 3: RAISE MATERIAL DEMAND */}
        {tab === 'DEMAND' && (
          <section className="space-y-4" aria-label="Raise material demand">
            <form
              onSubmit={(e) => void handleSubmitDemandForm(e)}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5"
            >
              <div>
                <h2 className="text-base font-bold text-slate-950">Raise Material Demand</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Request gold or silver of a specific caratage and weight from the workshop.
                </p>
              </div>

              {dmdError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {dmdError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2">
                {(['GOLD', 'SILVER'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setDmdMetal(m);
                      setDmdItemName(m === 'GOLD' ? 'Raw Gold' : 'Raw Silver');
                      const list = m === 'GOLD' ? hub.catalog.goldCarats : hub.catalog.silverCarats;
                      if (list[0]) setDmdCarat(list[0]);
                    }}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                      dmdMetal === m
                        ? m === 'GOLD'
                          ? 'bg-[#8A5D0F] border-[#8A5D0F] text-white'
                          : 'bg-slate-800 border-slate-800 text-white'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {m === 'GOLD' ? 'Gold' : 'Silver'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dmd-carat" className="block text-xs font-semibold text-slate-700 mb-1">
                    Caratage
                  </label>
                  <select
                    id="dmd-carat"
                    value={dmdCarat}
                    onChange={(e) => setDmdCarat(e.target.value)}
                    data-testid="karigar-demand-carat"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    {availableDemandCarats.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dmd-weight" className="block text-xs font-semibold text-slate-700 mb-1">
                    Required Weight (g)
                  </label>
                  <input
                    id="dmd-weight"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.000"
                    value={dmdWeight}
                    onChange={(e) => {
                      if (isValidDecimalWeightInput(e.target.value)) setDmdWeight(e.target.value);
                    }}
                    data-testid="karigar-demand-weight"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dmd-ornament" className="block text-xs font-semibold text-slate-700 mb-1">
                  For Ornament / Work Purpose
                </label>
                <input
                  id="dmd-ornament"
                  type="text"
                  placeholder="e.g. Temple Bangle Pair"
                  value={dmdOrnament}
                  onChange={(e) => setDmdOrnament(e.target.value)}
                  data-testid="karigar-demand-ornament"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label htmlFor="dmd-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  id="dmd-notes"
                  type="text"
                  placeholder="Any urgency or details"
                  value={dmdNotes}
                  onChange={(e) => setDmdNotes(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <button
                type="submit"
                data-testid="karigar-demand-submit"
                className="w-full min-h-[46px] rounded-xl bg-[#8A5D0F] text-white text-sm font-bold hover:bg-[#734C0B] flex items-center justify-center gap-2"
              >
                <PackagePlus className="w-4 h-4" />
                Raise Material Demand
              </button>
            </form>

            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                My Material Demands ({myDemands.length})
              </h3>
              {myDemands.length === 0 ? (
                <p className="text-xs text-slate-500 bg-white rounded-xl border border-slate-200 p-4 text-center">
                  No material demands submitted yet.
                </p>
              ) : (
                myDemands.map((m) => (
                  <div
                    key={m.demandId}
                    data-testid={`karigar-demand-history-${m.demandId}`}
                    className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-slate-950 font-mono-num">
                        {formatWeight(m.requestedWeight)} · {m.metalType} {m.carat}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          m.status === 'APPROVED_ISSUED'
                            ? 'bg-emerald-100 text-emerald-900'
                            : m.status === 'REJECTED'
                              ? 'bg-red-100 text-red-900'
                              : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {m.status === 'PENDING'
                          ? 'Pending'
                          : m.status === 'APPROVED_ISSUED'
                            ? 'Approved & Issued'
                            : 'Declined'}
                      </span>
                    </div>
                    {m.ornamentName && (
                      <p className="text-xs text-[#8A5D0F] font-medium">For: {m.ornamentName}</p>
                    )}
                    {m.ownerNote && (
                      <p className="text-[11px] text-slate-500">Owner: {m.ownerNote}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* TAB 4: PROFILE (Phone & Owner Photo LOCKED; Address, WhatsApp & Email EDITABLE + Backup) */}
        {tab === 'PROFILE' && (
          <section className="space-y-4" aria-label="Karigar profile and backup">
            {/* Strictly Owner-Controlled Identity Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center gap-3.5">
                <div className="relative shrink-0" data-testid="karigar-locked-photo">
                  <Avatar src={currentKarigar.photoDataUrl || null} name={currentKarigar.name} size="lg" />
                  <span
                    title="Photo provided by workshop owner — cannot be changed"
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center border-2 border-white"
                  >
                    <Lock className="w-3 h-3" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-slate-950 truncate">{currentKarigar.name}</p>
                  <p className="text-xs font-mono-num text-slate-700 flex items-center gap-1 mt-0.5">
                    <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                    <span data-testid="karigar-locked-phone">{currentKarigar.mobileNumber}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Photo &amp; Phone Number (Login ID) are supplied by the workshop owner and cannot be changed here.
                  </p>
                </div>
              </div>
            </div>

            {/* Editable Address + WhatsApp Number + Email ID */}
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5"
            >
              <h2 className="text-sm font-bold text-slate-950">Editable Profile &amp; Alert Contacts</h2>

              <div>
                <label htmlFor="profile-phone-ro" className="block text-xs font-semibold text-slate-500 mb-1">
                  Registered Phone Number (Login ID — Read-Only)
                </label>
                <input
                  id="profile-phone-ro"
                  type="text"
                  disabled
                  readOnly
                  value={currentKarigar.mobileNumber}
                  data-testid="karigar-profile-phone-readonly"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 bg-slate-100 text-slate-500 font-mono-num text-sm cursor-not-allowed"
                />
              </div>

              <div>
                <label htmlFor="profile-address" className="block text-xs font-semibold text-slate-700 mb-1">
                  Workshop / Residential Address (Editable)
                </label>
                <textarea
                  id="profile-address"
                  rows={2}
                  required
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  data-testid="karigar-profile-address"
                  className="w-full p-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#8A5D0F]"
                />
              </div>

              <div>
                <label htmlFor="profile-whatsapp" className="block text-xs font-semibold text-slate-700 mb-1">
                  WhatsApp Number (For Transaction Notifications)
                </label>
                <div className="relative">
                  <MessageCircle className="w-4 h-4 text-emerald-700 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="profile-whatsapp"
                    type="tel"
                    placeholder="Enter WhatsApp mobile number"
                    value={editWhatsApp}
                    onChange={(e) => setEditWhatsApp(e.target.value)}
                    data-testid="karigar-profile-whatsapp"
                    className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-300 font-mono-num text-sm focus:outline-none focus:border-[#8A5D0F]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="profile-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Email ID (For Notifications &amp; Your Data Backup)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="profile-email"
                    type="email"
                    placeholder="you@example.com"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    data-testid="karigar-profile-email"
                    className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#8A5D0F]"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-testid="karigar-profile-save-btn"
                className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800"
              >
                Save Profile Changes
              </button>
            </form>

            {/* Karigar-Side Data Backup & App Settings */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-950">My Data Backup &amp; Alerts</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Back up all your issued material checks, sent ornaments, and demands locally or email a copy to your Email ID.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadKarigarBackup}
                  data-testid="karigar-download-backup-btn"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="w-4 h-4" />
                  Download Backup (.json)
                </button>
                {backupEmailLink ? (
                  <a
                    href={backupEmailLink}
                    data-testid="karigar-email-backup-link"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFFBF0] border border-[#DFC07A] text-xs font-semibold text-[#7A520D] hover:bg-[#FEF3D6]"
                  >
                    <Mail className="w-4 h-4" />
                    Email Backup to Me
                  </a>
                ) : (
                  <div className="flex items-center justify-center min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 text-center">
                    Add Email ID above to email backups
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <PWAInstallButton appName="KarigarApp" compact alwaysShowGuideFallback />
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Mobile Thumb Bottom Navigation Bar */}
      <nav
        aria-label="Karigar app navigation"
        className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="max-w-md mx-auto grid grid-cols-4 h-[62px]">
          {(
            [
              { id: 'INCOMING', label: 'Incoming', icon: Inbox, badge: pendingDispatchCount },
              { id: 'SEND_ITEM', label: 'Send Item', icon: Send, badge: 0 },
              { id: 'DEMAND', label: 'Demand', icon: PackagePlus, badge: 0 },
              { id: 'PROFILE', label: 'Profile', icon: UserCircle2, badge: needsContactSetup ? 1 : 0 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                data-testid={`karigar-nav-${item.id.toLowerCase()}`}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  active ? 'text-[#8A5D0F] font-bold' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-num font-bold flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] leading-tight whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
