import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { DatabaseState, Goldsmith, GoldsmithTransaction, MetalType } from '../types/models';
import type {
  KarigarAccountSync,
  KarigarHubState,
  KarigarReturnRecord,
  MaterialDemandRecord,
  MaterialDispatchRecord,
  SyncNotificationKind,
  SyncNotificationRecord,
} from '../types/karigarSync';
import { auth, db, handleFirestoreError, OperationType, testFirestoreConnection } from './firebase';
import {
  calculateWeightDiscrepancy,
  computeOtpInviteId,
  createOtpExpiryIso,
  generateOwnerOtp,
  isOtpValid,
  normalizeLoginPhone,
  sanitizeKarigarSelfProfileUpdate,
} from './karigarSyncLogic';
import { formatWeight } from './precision';

const HUB_STORAGE_KEY = 'karatledger_karigar_hub_v1';
const BROADCAST_CHANNEL_NAME = 'karatledger_karigar_sync_v1';
const LOCAL_OWNER_UID = 'local-owner';

function createEmptyHubState(): KarigarHubState {
  return {
    version: 1,
    ownerUid: LOCAL_OWNER_UID,
    companyName: 'KaratLedger Workshop',
    ownerMobile: '',
    ownerEmail: '',
    catalog: {
      items: ['Ring', 'Necklace', 'Bangle', 'Chain', 'Earrings', 'Pendant', 'Raw Gold', 'Raw Silver'],
      goldCarats: ['24K (999)', '22K (916)', '18K (750)', '14K (585)'],
      silverCarats: ['99.9 Fine Silver', '92.5 Sterling Silver', '80% Tunch Silver'],
    },
    karigars: [],
    dispatches: [],
    returns: [],
    demands: [],
    notifications: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadLocalHubState(): KarigarHubState {
  if (typeof window === 'undefined') return createEmptyHubState();
  try {
    const raw = window.localStorage.getItem(HUB_STORAGE_KEY);
    if (!raw) return createEmptyHubState();
    const parsed = JSON.parse(raw) as Partial<KarigarHubState>;
    if (parsed && parsed.version === 1) {
      return {
        ...createEmptyHubState(),
        ...parsed,
        karigars: Array.isArray(parsed.karigars) ? parsed.karigars : [],
        dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
        returns: Array.isArray(parsed.returns) ? parsed.returns : [],
        demands: Array.isArray(parsed.demands) ? parsed.demands : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      };
    }
  } catch {
    // ignore storage read error
  }
  return createEmptyHubState();
}

function broadcastHubUpdate(state: KarigarHubState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HUB_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      ch.postMessage({ type: 'HUB_UPDATED', updatedAt: state.updatedAt });
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

export function updateLocalHubState(
  updater: (prev: KarigarHubState) => KarigarHubState,
): KarigarHubState {
  const prev = loadLocalHubState();
  const next: KarigarHubState = {
    ...updater(prev),
    updatedAt: new Date().toISOString(),
  };
  broadcastHubUpdate(next);
  return next;
}

export function subscribeLocalHubChanges(onChange: (state: KarigarHubState) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleStorage = (e: StorageEvent) => {
    if (e.key === HUB_STORAGE_KEY) {
      onChange(loadLocalHubState());
    }
  };
  window.addEventListener('storage', handleStorage);

  let ch: BroadcastChannel | null = null;
  if ('BroadcastChannel' in window) {
    try {
      ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      ch.onmessage = () => {
        onChange(loadLocalHubState());
      };
    } catch {
      ch = null;
    }
  }

  return () => {
    window.removeEventListener('storage', handleStorage);
    ch?.close();
  };
}

/**
 * Browser Notification API helper (works when user grants phone/browser notifications).
 */
export function getNotificationPermissionStatus(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export function triggerDeviceNotification(title: string, body: string, tag?: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;
  try {
    new window.Notification(title, {
      body,
      icon: '/karigar-192x192.png',
      badge: '/karigar-192x192.png',
      tag,
    });
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) =>
          reg.showNotification(title, {
            body,
            icon: '/karigar-192x192.png',
            tag,
          }),
        )
        .catch(() => {});
    }
  }
}

function getVerifiedOwnerUid(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  return user.uid;
}

function timestampToIso(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  return new Date().toISOString();
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

/**
 * Keeps the local Karigar Hub mirrored with the Owner's DatabaseState (company profile,
 * master items/caratages, and registered goldsmiths + photos).
 */
export function mirrorOwnerDatabaseToLocalHub(appDb: DatabaseState): KarigarHubState {
  const cloudOwnerUid = getVerifiedOwnerUid() || LOCAL_OWNER_UID;
  const goldCarats = appDb.masterCaratages
    .filter((c) => c.metalType === 'GOLD')
    .map((c) => c.name);
  const silverCarats = appDb.masterCaratages
    .filter((c) => c.metalType === 'SILVER')
    .map((c) => c.name);

  return updateLocalHubState((prev) => {
    const existingById = new Map(prev.karigars.map((k) => [k.karigarId, k]));
    const nowIso = new Date().toISOString();

    const syncedKarigars: KarigarAccountSync[] = appDb.goldsmiths.map((gs) => {
      const existing = existingById.get(gs.id);
      return {
        karigarId: gs.id,
        ownerUid: cloudOwnerUid,
        karigarUid: existing?.karigarUid || '',
        claimedInviteId: existing?.claimedInviteId || '',
        name: gs.name,
        mobileNumber: gs.mobileNumber,
        // Preserve karigar-updated address/whatsapp/email if newer, else owner value
        address: existing?.address || gs.address,
        photoDataUrl: gs.photoDataUrl || '',
        whatsappNumber: existing?.whatsappNumber || gs.whatsappNumber || '',
        emailId: existing?.emailId || gs.emailId || '',
        otpActive: existing?.otpActive ?? true,
        otpExpiresAt: existing?.otpExpiresAt || createOtpExpiryIso(),
        activeOtp: existing?.activeOtp || generateOwnerOtp(),
        companyName: appDb.profile.companyName || prev.companyName,
        ownerMobile: appDb.profile.mobileNumber || prev.ownerMobile,
        ownerEmail: appDb.profile.emailAddress || prev.ownerEmail,
        createdAt: existing?.createdAt || gs.createdAt || nowIso,
        updatedAt: nowIso,
      };
    });

    return {
      ...prev,
      ownerUid: cloudOwnerUid,
      companyName: appDb.profile.companyName || prev.companyName,
      ownerMobile: appDb.profile.mobileNumber || prev.ownerMobile,
      ownerEmail: appDb.profile.emailAddress || prev.ownerEmail,
      catalog: {
        items:
          appDb.masterItems.length > 0
            ? appDb.masterItems.map((i) => i.name)
            : prev.catalog.items,
        goldCarats: goldCarats.length > 0 ? goldCarats : prev.catalog.goldCarats,
        silverCarats: silverCarats.length > 0 ? silverCarats : prev.catalog.silverCarats,
      },
      karigars: syncedKarigars,
    };
  });
}

/**
 * Ensures the Owner's Firestore root `/workshops/{ownerUid}` document exists.
 */
export async function syncOwnerWorkshopToCloud(appDb: DatabaseState): Promise<void> {
  const ownerUid = getVerifiedOwnerUid();
  if (!ownerUid) return;
  await testFirestoreConnection();

  const path = `workshops/${ownerUid}`;
  const ref = doc(db, 'workshops', ownerUid);
  try {
    const snap = await getDoc(ref);
    const payload = {
      ownerUid,
      ownerEmail: (auth.currentUser?.email || appDb.profile.emailAddress || 'owner@karatledger.app').slice(0, 200),
      companyName: (appDb.profile.companyName || 'KaratLedger Workshop').slice(0, 160),
      businessAddress: (appDb.profile.businessAddress || '').slice(0, 400),
      mobileNumber: (appDb.profile.mobileNumber || '').slice(0, 30),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Owner creates or updates a Goldsmith profile and generates/refreshes a 6-digit Owner OTP
 * (syncs both to local real-time hub and Firestore cloud when Owner is signed in).
 */
export async function upsertKarigarAndIssueOtp(
  gs: Goldsmith,
  appDb: DatabaseState,
  forceNewOtp: boolean = false,
): Promise<{ account: KarigarAccountSync; otp: string }> {
  const ownerUid = getVerifiedOwnerUid() || LOCAL_OWNER_UID;
  const nowIso = new Date().toISOString();
  const existingHub = loadLocalHubState();
  const prevAcc = existingHub.karigars.find((k) => k.karigarId === gs.id);

  const shouldGenerateNew = forceNewOtp || !prevAcc?.activeOtp || !prevAcc.otpActive;
  const otp = shouldGenerateNew ? generateOwnerOtp() : prevAcc.activeOtp!;
  const otpExpiresAt = shouldGenerateNew
    ? createOtpExpiryIso()
    : prevAcc?.otpExpiresAt || createOtpExpiryIso();

  const account: KarigarAccountSync = {
    karigarId: gs.id,
    ownerUid,
    karigarUid: prevAcc?.karigarUid || '',
    claimedInviteId: prevAcc?.claimedInviteId || '',
    name: gs.name.slice(0, 140),
    mobileNumber: gs.mobileNumber.slice(0, 30),
    address: gs.address.slice(0, 400),
    photoDataUrl: (gs.photoDataUrl || '').slice(0, 180000),
    whatsappNumber: (gs.whatsappNumber ?? prevAcc?.whatsappNumber ?? '').slice(0, 30),
    emailId: (gs.emailId ?? prevAcc?.emailId ?? '').slice(0, 200),
    otpActive: true,
    otpExpiresAt,
    activeOtp: otp,
    companyName: appDb.profile.companyName || 'KaratLedger Workshop',
    ownerMobile: appDb.profile.mobileNumber || '',
    ownerEmail: appDb.profile.emailAddress || '',
    createdAt: prevAcc?.createdAt || gs.createdAt || nowIso,
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => {
    const exists = prev.karigars.some((k) => k.karigarId === account.karigarId);
    return {
      ...prev,
      ownerUid,
      companyName: account.companyName,
      karigars: exists
        ? prev.karigars.map((k) => (k.karigarId === account.karigarId ? account : k))
        : [...prev.karigars, account],
    };
  });

  // Cloud Firestore write (if Owner signed into Google Cloud Sync)
  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid) {
    await syncOwnerWorkshopToCloud(appDb);
    const karigarPath = `workshops/${verifiedUid}/karigars/${gs.id}`;
    const karigarRef = doc(db, 'workshops', verifiedUid, 'karigars', gs.id);
    try {
      const snap = await getDoc(karigarRef);
      const cloudFields = {
        karigarId: account.karigarId,
        ownerUid: verifiedUid,
        karigarUid: snap.exists() ? (snap.data().karigarUid ?? '') : '',
        claimedInviteId: snap.exists() ? (snap.data().claimedInviteId ?? '') : '',
        name: account.name,
        mobileNumber: account.mobileNumber,
        address: account.address,
        photoDataUrl: account.photoDataUrl,
        whatsappNumber: account.whatsappNumber,
        emailId: account.emailId,
        otpActive: true,
        otpExpiresAt: account.otpExpiresAt,
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(karigarRef, { ...cloudFields, createdAt: serverTimestamp() });
      } else {
        await updateDoc(karigarRef, {
          name: cloudFields.name,
          mobileNumber: cloudFields.mobileNumber,
          address: cloudFields.address,
          photoDataUrl: cloudFields.photoDataUrl,
          whatsappNumber: cloudFields.whatsappNumber,
          emailId: cloudFields.emailId,
          otpActive: true,
          otpExpiresAt: cloudFields.otpExpiresAt,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, karigarPath);
    }

    // Write non-enumerable hash-keyed OTP invite
    const inviteId = await computeOtpInviteId(account.mobileNumber, otp);
    const invitePath = `otpInvites/${inviteId}`;
    try {
      await setDoc(doc(db, 'otpInvites', inviteId), {
        inviteId,
        ownerUid: verifiedUid,
        karigarId: account.karigarId,
        companyName: account.companyName.slice(0, 160),
        expiresAt: account.otpExpiresAt,
        consumed: false,
        claimedByUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, invitePath);
    }
  }

  return { account, otp };
}

async function appendNotification(params: {
  ownerUid: string;
  recipientUid: string;
  recipientRole: 'OWNER' | 'KARIGAR';
  karigarId: string;
  kind: SyncNotificationKind;
  title: string;
  body: string;
  refId: string;
}): Promise<SyncNotificationRecord> {
  const nowIso = new Date().toISOString();
  const notif: SyncNotificationRecord = {
    notifId: makeSafeId('NTF'),
    ownerUid: params.ownerUid,
    recipientUid: params.recipientUid,
    recipientRole: params.recipientRole,
    karigarId: params.karigarId,
    kind: params.kind,
    title: params.title.slice(0, 140),
    body: params.body.slice(0, 500),
    refId: params.refId.slice(0, 128),
    read: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    notifications: [notif, ...prev.notifications].slice(0, 200),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && params.ownerUid !== LOCAL_OWNER_UID) {
    const path = `workshops/${params.ownerUid}/notifications/${notif.notifId}`;
    try {
      await setDoc(doc(db, 'workshops', params.ownerUid, 'notifications', notif.notifId), {
        ...notif,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  return notif;
}

/**
 * Owner issues material (DEBIT) -> creates MaterialDispatch + Karigar notification.
 */
export async function createMaterialDispatchForTx(
  tx: GoldsmithTransaction,
  karigar: Goldsmith,
  companyName: string,
): Promise<MaterialDispatchRecord> {
  const nowIso = new Date().toISOString();
  const hub = loadLocalHubState();
  const syncedKarigar = hub.karigars.find((k) => k.karigarId === karigar.id);
  const ownerUid = getVerifiedOwnerUid() || hub.ownerUid || LOCAL_OWNER_UID;

  const dispatch: MaterialDispatchRecord = {
    dispatchId: makeSafeId('DSP'),
    transactionId: tx.transactionId,
    ownerUid,
    karigarId: karigar.id,
    karigarUid: syncedKarigar?.karigarUid || '',
    karigarName: karigar.name.slice(0, 140),
    metalType: tx.metalType,
    itemName: tx.itemName.slice(0, 120),
    ornamentName: (tx.ornamentName || '').slice(0, 140),
    carat: tx.carat.slice(0, 60),
    issuedWeight: tx.weight,
    notes: (tx.notes || '').slice(0, 500),
    transactionDate: tx.transactionDate,
    status: 'PENDING_ACCEPTANCE',
    karigarObservedWeight: 0,
    weightDifference: 0,
    karigarResponseNote: '',
    ownerResolutionNote: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    dispatches: [dispatch, ...prev.dispatches],
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && ownerUid === verifiedUid) {
    const path = `workshops/${ownerUid}/dispatches/${dispatch.dispatchId}`;
    try {
      await setDoc(doc(db, 'workshops', ownerUid, 'dispatches', dispatch.dispatchId), {
        ...dispatch,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  await appendNotification({
    ownerUid,
    recipientUid: dispatch.karigarUid || dispatch.karigarId,
    recipientRole: 'KARIGAR',
    karigarId: karigar.id,
    kind: 'MATERIAL_ISSUED',
    title: `Material Issued: ${formatWeight(tx.weight)} ${tx.carat}`,
    body: `${companyName} issued ${tx.itemName}${tx.ornamentName ? ` (${tx.ornamentName})` : ''} (${tx.metalType}, ${tx.carat}, ${formatWeight(tx.weight)}). Check weight & carat to accept.`,
    refId: dispatch.dispatchId,
  });

  return dispatch;
}

/**
 * Karigar authenticates via Phone Number (Login ID) + Owner-provided 6-digit OTP.
 * Supports both local workshop hub AND live Firebase Cloud Invite claiming!
 */
export async function authenticateKarigarWithOtp(
  phoneInput: string,
  otpInput: string,
): Promise<{ ok: true; karigar: KarigarAccountSync; mode: 'CLOUD' | 'LOCAL' } | { ok: false; error: string }> {
  const normPhone = normalizeLoginPhone(phoneInput);
  const cleanOtp = otpInput.replace(/\D/g, '');
  if (normPhone.length < 10) {
    return { ok: false, error: 'Enter your registered 10-digit phone number (Login ID).' };
  }
  if (cleanOtp.length !== 6) {
    return { ok: false, error: 'Enter the 6-digit OTP provided by the workshop owner.' };
  }

  // 1. If Karigar has connected Google Auth for Cloud Sync, try claiming Firestore OTP invite first
  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid) {
    const inviteId = await computeOtpInviteId(normPhone, cleanOtp);
    const invitePath = `otpInvites/${inviteId}`;
    try {
      const inviteSnap = await getDoc(doc(db, 'otpInvites', inviteId));
      if (inviteSnap.exists()) {
        const inv = inviteSnap.data();
        const expiresMs = Date.parse(String(inv.expiresAt || ''));
        if (inv.consumed === true && inv.claimedByUid !== verifiedUid) {
          return { ok: false, error: 'This OTP has already been used. Ask the owner for a fresh OTP.' };
        }
        if (Number.isFinite(expiresMs) && Date.now() > expiresMs) {
          return { ok: false, error: 'This OTP has expired. Ask the owner to generate a new OTP.' };
        }
        const ownerUid = String(inv.ownerUid);
        const karigarId = String(inv.karigarId);
        const karigarRef = doc(db, 'workshops', ownerUid, 'karigars', karigarId);

        if (inv.consumed === false) {
          const batch = writeBatch(db);
          batch.update(doc(db, 'otpInvites', inviteId), {
            consumed: true,
            claimedByUid: verifiedUid,
            updatedAt: serverTimestamp(),
          });
          batch.update(karigarRef, {
            karigarUid: verifiedUid,
            claimedInviteId: inviteId,
            otpActive: false,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        }

        const kSnap = await getDoc(karigarRef);
        if (kSnap.exists()) {
          const kd = kSnap.data();
          const account: KarigarAccountSync = {
            karigarId: String(kd.karigarId),
            ownerUid,
            karigarUid: verifiedUid,
            claimedInviteId: inviteId,
            name: String(kd.name),
            mobileNumber: String(kd.mobileNumber),
            address: String(kd.address || ''),
            photoDataUrl: String(kd.photoDataUrl || ''),
            whatsappNumber: String(kd.whatsappNumber || ''),
            emailId: String(kd.emailId || auth.currentUser?.email || ''),
            otpActive: false,
            otpExpiresAt: String(kd.otpExpiresAt || ''),
            companyName: String(inv.companyName || 'KaratLedger Workshop'),
            ownerMobile: '',
            ownerEmail: '',
            createdAt: timestampToIso(kd.createdAt),
            updatedAt: timestampToIso(kd.updatedAt),
          };
          return { ok: true, karigar: account, mode: 'CLOUD' };
        }
      }
    } catch {
      // Fall through to local hub verification if not found in cloud
    }
  }

  // 2. Verify against Local Real-Time Sync Hub
  const hub = loadLocalHubState();
  const matched = hub.karigars.find(
    (k) => normalizeLoginPhone(k.mobileNumber) === normPhone,
  );
  if (!matched) {
    return {
      ok: false,
      error: 'No karigar account found for this phone number. Ask your workshop owner to register you first.',
    };
  }
  if (!matched.otpActive || !isOtpValid(cleanOtp, matched.activeOtp, matched.otpExpiresAt)) {
    return {
      ok: false,
      error: 'Invalid or expired OTP. Please check the 6-digit OTP sent by your workshop owner.',
    };
  }

  return { ok: true, karigar: matched, mode: 'LOCAL' };
}

/**
 * Karigar responds to an issued material dispatch: Accept, Reject, or Request Weight Difference.
 */
export async function respondToMaterialDispatch(params: {
  dispatch: MaterialDispatchRecord;
  action: 'ACCEPTED' | 'REJECTED' | 'WEIGHT_DIFF_REQUESTED';
  observedWeight?: number;
  note: string;
}): Promise<MaterialDispatchRecord> {
  const { dispatch, action, note } = params;
  const nowIso = new Date().toISOString();
  const observed =
    action === 'WEIGHT_DIFF_REQUESTED' && typeof params.observedWeight === 'number'
      ? params.observedWeight
      : action === 'ACCEPTED'
        ? dispatch.issuedWeight
        : 0;
  const diff =
    action === 'WEIGHT_DIFF_REQUESTED'
      ? calculateWeightDiscrepancy(dispatch.issuedWeight, observed)
      : 0;

  const updated: MaterialDispatchRecord = {
    ...dispatch,
    status: action,
    karigarObservedWeight: observed,
    weightDifference: diff,
    karigarResponseNote: note.trim().slice(0, 500),
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    dispatches: prev.dispatches.map((d) =>
      d.dispatchId === dispatch.dispatchId ? updated : d,
    ),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && dispatch.ownerUid !== LOCAL_OWNER_UID && dispatch.karigarUid === verifiedUid) {
    const path = `workshops/${dispatch.ownerUid}/dispatches/${dispatch.dispatchId}`;
    try {
      await updateDoc(doc(db, 'workshops', dispatch.ownerUid, 'dispatches', dispatch.dispatchId), {
        status: updated.status,
        karigarObservedWeight: updated.karigarObservedWeight,
        weightDifference: updated.weightDifference,
        karigarResponseNote: updated.karigarResponseNote,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  const kind: SyncNotificationKind =
    action === 'ACCEPTED'
      ? 'DISPATCH_ACCEPTED'
      : action === 'REJECTED'
        ? 'DISPATCH_REJECTED'
        : 'WEIGHT_DIFF_REQUESTED';

  const title =
    action === 'ACCEPTED'
      ? `${dispatch.karigarName} accepted ${formatWeight(dispatch.issuedWeight)}`
      : action === 'REJECTED'
        ? `${dispatch.karigarName} rejected ${dispatch.transactionId}`
        : `Weight Difference reported by ${dispatch.karigarName}`;

  const body =
    action === 'ACCEPTED'
      ? `${dispatch.karigarName} verified weight (${formatWeight(dispatch.issuedWeight)}) and carat (${dispatch.carat}) for ${dispatch.itemName}.`
      : action === 'REJECTED'
        ? `${dispatch.karigarName} rejected ${dispatch.itemName} (${formatWeight(dispatch.issuedWeight)} ${dispatch.carat}). Reason: ${updated.karigarResponseNote || 'Not specified'}.`
        : `${dispatch.karigarName} measured ${formatWeight(observed)} vs issued ${formatWeight(dispatch.issuedWeight)} (diff ${formatWeight(diff)}) on ${dispatch.transactionId}. ${updated.karigarResponseNote}`;

  await appendNotification({
    ownerUid: dispatch.ownerUid,
    recipientUid: dispatch.ownerUid,
    recipientRole: 'OWNER',
    karigarId: dispatch.karigarId,
    kind,
    title,
    body,
    refId: dispatch.dispatchId,
  });

  return updated;
}

/**
 * Owner resolves a weight-difference request (accepting karigar's observed weight & adjusting ledger).
 */
export async function resolveDispatchWeightDifference(params: {
  dispatch: MaterialDispatchRecord;
  resolvedWeight: number;
  ownerNote: string;
  companyName: string;
}): Promise<MaterialDispatchRecord> {
  const { dispatch, resolvedWeight, ownerNote, companyName } = params;
  const nowIso = new Date().toISOString();
  const updated: MaterialDispatchRecord = {
    ...dispatch,
    issuedWeight: resolvedWeight,
    weightDifference: 0,
    status: 'WEIGHT_ADJUSTED',
    ownerResolutionNote: ownerNote.trim().slice(0, 500),
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    dispatches: prev.dispatches.map((d) =>
      d.dispatchId === dispatch.dispatchId ? updated : d,
    ),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && dispatch.ownerUid === verifiedUid) {
    const path = `workshops/${dispatch.ownerUid}/dispatches/${dispatch.dispatchId}`;
    try {
      await updateDoc(doc(db, 'workshops', dispatch.ownerUid, 'dispatches', dispatch.dispatchId), {
        issuedWeight: updated.issuedWeight,
        weightDifference: 0,
        status: 'WEIGHT_ADJUSTED',
        ownerResolutionNote: updated.ownerResolutionNote,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  await appendNotification({
    ownerUid: dispatch.ownerUid,
    recipientUid: dispatch.karigarUid || dispatch.karigarId,
    recipientRole: 'KARIGAR',
    karigarId: dispatch.karigarId,
    kind: 'WEIGHT_ADJUSTED',
    title: `Weight Adjusted: ${formatWeight(resolvedWeight)}`,
    body: `${companyName} adjusted ${dispatch.transactionId} (${dispatch.itemName}, ${dispatch.carat}) to ${formatWeight(resolvedWeight)}. ${updated.ownerResolutionNote}`,
    refId: dispatch.dispatchId,
  });

  return updated;
}

/**
 * Karigar sends finished item or material back to Owner (with carat, weight, and wastage charge).
 */
export async function submitKarigarReturn(params: {
  karigar: KarigarAccountSync;
  metalType: MetalType;
  itemName: string;
  carat: string;
  weight: number;
  wastage: number;
  notes: string;
}): Promise<KarigarReturnRecord> {
  const nowIso = new Date().toISOString();
  const ret: KarigarReturnRecord = {
    returnId: makeSafeId('RET'),
    ownerUid: params.karigar.ownerUid,
    karigarId: params.karigar.karigarId,
    karigarUid: params.karigar.karigarUid || params.karigar.karigarId,
    karigarName: params.karigar.name.slice(0, 140),
    metalType: params.metalType,
    itemName: params.itemName.trim().slice(0, 140),
    carat: params.carat.trim().slice(0, 60),
    karigarWeight: params.weight,
    karigarWastage: params.wastage,
    karigarNotes: params.notes.trim().slice(0, 500),
    status: 'PENDING_OWNER_VERIFICATION',
    ownerVerifiedWeight: params.weight,
    ownerVerifiedWastage: params.wastage,
    ownerNotes: '',
    linkedTransactionId: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    returns: [ret, ...prev.returns],
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && params.karigar.ownerUid !== LOCAL_OWNER_UID && params.karigar.karigarUid === verifiedUid) {
    const path = `workshops/${params.karigar.ownerUid}/returns/${ret.returnId}`;
    try {
      await setDoc(doc(db, 'workshops', params.karigar.ownerUid, 'returns', ret.returnId), {
        ...ret,
        karigarUid: verifiedUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  await appendNotification({
    ownerUid: ret.ownerUid,
    recipientUid: ret.ownerUid,
    recipientRole: 'OWNER',
    karigarId: ret.karigarId,
    kind: 'RETURN_SUBMITTED',
    title: `Item Sent by ${ret.karigarName}: ${ret.itemName}`,
    body: `${ret.karigarName} sent ${ret.itemName} (${ret.metalType}, ${ret.carat}) — Weight ${formatWeight(ret.karigarWeight)}, Claimed Wastage ${formatWeight(ret.karigarWastage)}. Verify before accepting.`,
    refId: ret.returnId,
  });

  return ret;
}

/**
 * Owner verifies an incoming Karigar return (may edit wastage & weight before accepting) or rejects it.
 */
export async function ownerVerifyKarigarReturn(params: {
  ret: KarigarReturnRecord;
  decision: 'VERIFIED_ACCEPTED' | 'REJECTED';
  verifiedWeight: number;
  verifiedWastage: number;
  ownerNotes: string;
  linkedTransactionId: string;
  companyName: string;
}): Promise<KarigarReturnRecord> {
  const nowIso = new Date().toISOString();
  const updated: KarigarReturnRecord = {
    ...params.ret,
    status: params.decision,
    ownerVerifiedWeight: params.decision === 'VERIFIED_ACCEPTED' ? params.verifiedWeight : 0,
    ownerVerifiedWastage: params.decision === 'VERIFIED_ACCEPTED' ? params.verifiedWastage : 0,
    ownerNotes: params.ownerNotes.trim().slice(0, 500),
    linkedTransactionId: params.linkedTransactionId.slice(0, 128),
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    returns: prev.returns.map((r) => (r.returnId === updated.returnId ? updated : r)),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && params.ret.ownerUid === verifiedUid) {
    const path = `workshops/${params.ret.ownerUid}/returns/${updated.returnId}`;
    try {
      await updateDoc(doc(db, 'workshops', params.ret.ownerUid, 'returns', updated.returnId), {
        status: updated.status,
        ownerVerifiedWeight: updated.ownerVerifiedWeight,
        ownerVerifiedWastage: updated.ownerVerifiedWastage,
        ownerNotes: updated.ownerNotes,
        linkedTransactionId: updated.linkedTransactionId,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  await appendNotification({
    ownerUid: updated.ownerUid,
    recipientUid: updated.karigarUid || updated.karigarId,
    recipientRole: 'KARIGAR',
    karigarId: updated.karigarId,
    kind: params.decision === 'VERIFIED_ACCEPTED' ? 'RETURN_VERIFIED' : 'RETURN_REJECTED',
    title:
      params.decision === 'VERIFIED_ACCEPTED'
        ? `Item Verified & Accepted: ${updated.itemName}`
        : `Returned Item Rejected: ${updated.itemName}`,
    body:
      params.decision === 'VERIFIED_ACCEPTED'
        ? `${params.companyName} accepted ${updated.itemName} (${updated.carat}) — Weight ${formatWeight(updated.ownerVerifiedWeight)}, Final Wastage ${formatWeight(updated.ownerVerifiedWastage)}.`
        : `${params.companyName} rejected ${updated.itemName}. Note: ${updated.ownerNotes || 'Check with workshop.'}`,
    refId: updated.returnId,
  });

  return updated;
}

/**
 * Karigar raises a Material Demand for metal of a specific caratage & weight.
 */
export async function submitMaterialDemand(params: {
  karigar: KarigarAccountSync;
  metalType: MetalType;
  itemName: string;
  ornamentName: string;
  carat: string;
  requestedWeight: number;
  notes: string;
}): Promise<MaterialDemandRecord> {
  const nowIso = new Date().toISOString();
  const demand: MaterialDemandRecord = {
    demandId: makeSafeId('DMD'),
    ownerUid: params.karigar.ownerUid,
    karigarId: params.karigar.karigarId,
    karigarUid: params.karigar.karigarUid || params.karigar.karigarId,
    karigarName: params.karigar.name.slice(0, 140),
    metalType: params.metalType,
    itemName: params.itemName.trim().slice(0, 120),
    ornamentName: params.ornamentName.trim().slice(0, 140),
    carat: params.carat.trim().slice(0, 60),
    requestedWeight: params.requestedWeight,
    notes: params.notes.trim().slice(0, 500),
    status: 'PENDING',
    ownerNote: '',
    linkedDispatchId: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    demands: [demand, ...prev.demands],
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && params.karigar.ownerUid !== LOCAL_OWNER_UID && params.karigar.karigarUid === verifiedUid) {
    const path = `workshops/${params.karigar.ownerUid}/demands/${demand.demandId}`;
    try {
      await setDoc(doc(db, 'workshops', params.karigar.ownerUid, 'demands', demand.demandId), {
        ...demand,
        karigarUid: verifiedUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  await appendNotification({
    ownerUid: demand.ownerUid,
    recipientUid: demand.ownerUid,
    recipientRole: 'OWNER',
    karigarId: demand.karigarId,
    kind: 'DEMAND_RAISED',
    title: `Material Demand from ${demand.karigarName}`,
    body: `${demand.karigarName} requested ${formatWeight(demand.requestedWeight)} of ${demand.metalType} (${demand.carat}) for ${demand.ornamentName || demand.itemName}.`,
    refId: demand.demandId,
  });

  return demand;
}

/**
 * Owner approves or rejects a Karigar's Material Demand.
 */
export async function ownerDecideMaterialDemand(params: {
  demand: MaterialDemandRecord;
  decision: 'APPROVED_ISSUED' | 'REJECTED';
  ownerNote: string;
  linkedDispatchId: string;
  companyName: string;
}): Promise<MaterialDemandRecord> {
  const nowIso = new Date().toISOString();
  const updated: MaterialDemandRecord = {
    ...params.demand,
    status: params.decision,
    ownerNote: params.ownerNote.trim().slice(0, 500),
    linkedDispatchId: params.linkedDispatchId.slice(0, 128),
    updatedAt: nowIso,
  };

  updateLocalHubState((prev) => ({
    ...prev,
    demands: prev.demands.map((d) => (d.demandId === updated.demandId ? updated : d)),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && params.demand.ownerUid === verifiedUid) {
    const path = `workshops/${params.demand.ownerUid}/demands/${updated.demandId}`;
    try {
      await updateDoc(doc(db, 'workshops', params.demand.ownerUid, 'demands', updated.demandId), {
        status: updated.status,
        ownerNote: updated.ownerNote,
        linkedDispatchId: updated.linkedDispatchId,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  await appendNotification({
    ownerUid: updated.ownerUid,
    recipientUid: updated.karigarUid || updated.karigarId,
    recipientRole: 'KARIGAR',
    karigarId: updated.karigarId,
    kind: params.decision === 'APPROVED_ISSUED' ? 'DEMAND_APPROVED' : 'DEMAND_REJECTED',
    title:
      params.decision === 'APPROVED_ISSUED'
        ? `Demand Approved & Issued (${formatWeight(updated.requestedWeight)})`
        : `Material Demand Declined`,
    body:
      params.decision === 'APPROVED_ISSUED'
        ? `${params.companyName} approved your demand for ${formatWeight(updated.requestedWeight)} ${updated.carat}. Please verify the issued material in Incoming.`
        : `${params.companyName} declined your demand for ${formatWeight(updated.requestedWeight)} ${updated.carat}. ${updated.ownerNote}`,
    refId: updated.demandId,
  });

  return updated;
}

/**
 * Karigar updates ONLY their allowed profile fields (address, whatsappNumber, emailId).
 * Phone number and owner-supplied photo are strictly preserved!
 */
export async function updateKarigarSelfProfile(
  karigar: KarigarAccountSync,
  patch: { address?: string; whatsappNumber?: string; emailId?: string },
): Promise<KarigarAccountSync> {
  const sanitized = sanitizeKarigarSelfProfileUpdate(karigar, patch);

  updateLocalHubState((prev) => ({
    ...prev,
    karigars: prev.karigars.map((k) =>
      k.karigarId === sanitized.karigarId ? sanitized : k,
    ),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && karigar.ownerUid !== LOCAL_OWNER_UID && karigar.karigarUid === verifiedUid) {
    const path = `workshops/${karigar.ownerUid}/karigars/${karigar.karigarId}`;
    try {
      await updateDoc(doc(db, 'workshops', karigar.ownerUid, 'karigars', karigar.karigarId), {
        address: sanitized.address,
        whatsappNumber: sanitized.whatsappNumber,
        emailId: sanitized.emailId,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  return sanitized;
}

export async function markNotificationRead(notif: SyncNotificationRecord): Promise<void> {
  if (notif.read) return;
  const nowIso = new Date().toISOString();
  updateLocalHubState((prev) => ({
    ...prev,
    notifications: prev.notifications.map((n) =>
      n.notifId === notif.notifId ? { ...n, read: true, updatedAt: nowIso } : n,
    ),
  }));

  const verifiedUid = getVerifiedOwnerUid();
  if (verifiedUid && notif.ownerUid !== LOCAL_OWNER_UID) {
    const path = `workshops/${notif.ownerUid}/notifications/${notif.notifId}`;
    try {
      await updateDoc(doc(db, 'workshops', notif.ownerUid, 'notifications', notif.notifId), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore if local-only notification
    }
  }
}

export async function markAllNotificationsRead(
  role: 'OWNER' | 'KARIGAR',
  karigarId?: string,
): Promise<void> {
  const hub = loadLocalHubState();
  const targets = hub.notifications.filter(
    (n) =>
      !n.read &&
      n.recipientRole === role &&
      (role === 'OWNER' || n.karigarId === karigarId),
  );
  if (targets.length === 0) return;

  const targetIds = new Set(targets.map((t) => t.notifId));
  const nowIso = new Date().toISOString();
  updateLocalHubState((prev) => ({
    ...prev,
    notifications: prev.notifications.map((n) =>
      targetIds.has(n.notifId) ? { ...n, read: true, updatedAt: nowIso } : n,
    ),
  }));
}

/**
 * Attaches live Firestore onSnapshot listeners for the signed-in Owner and merges
 * remote changes seamlessly into the local hub state.
 */
export function subscribeOwnerCloudListeners(
  ownerUid: string,
  onMergedState: (state: KarigarHubState) => void,
): () => void {
  const unsubs: Unsubscribe[] = [];

  const attach = <T,>(
    colName: 'karigars' | 'dispatches' | 'returns' | 'demands' | 'notifications',
    mapDoc: (raw: Record<string, unknown>) => T,
    apply: (prev: KarigarHubState, items: T[]) => KarigarHubState,
  ) => {
    const path = `workshops/${ownerUid}/${colName}`;
    const q = query(collection(db, 'workshops', ownerUid, colName), where('ownerUid', '==', ownerUid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map((d) => mapDoc(d.data() as Record<string, unknown>));
        const next = updateLocalHubState((prev) => apply(prev, items));
        onMergedState(next);
      },
      (error) => {
        console.warn(`Cloud listener paused for ${path}:`, error.message);
      },
    );
    unsubs.push(unsub);
  };

  attach<KarigarAccountSync>(
    'karigars',
    (d) => ({
      karigarId: String(d.karigarId),
      ownerUid: String(d.ownerUid),
      karigarUid: String(d.karigarUid || ''),
      claimedInviteId: String(d.claimedInviteId || ''),
      name: String(d.name),
      mobileNumber: String(d.mobileNumber),
      address: String(d.address || ''),
      photoDataUrl: String(d.photoDataUrl || ''),
      whatsappNumber: String(d.whatsappNumber || ''),
      emailId: String(d.emailId || ''),
      otpActive: Boolean(d.otpActive),
      otpExpiresAt: String(d.otpExpiresAt || ''),
      companyName: '',
      ownerMobile: '',
      ownerEmail: '',
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    }),
    (prev, remote) => {
      const localMap = new Map(prev.karigars.map((k) => [k.karigarId, k]));
      for (const rk of remote) {
        const lk = localMap.get(rk.karigarId);
        localMap.set(rk.karigarId, {
          ...rk,
          activeOtp: lk?.activeOtp,
          companyName: lk?.companyName || prev.companyName,
          ownerMobile: lk?.ownerMobile || prev.ownerMobile,
          ownerEmail: lk?.ownerEmail || prev.ownerEmail,
        });
      }
      return { ...prev, karigars: Array.from(localMap.values()) };
    },
  );

  attach<MaterialDispatchRecord>(
    'dispatches',
    (d) => ({
      dispatchId: String(d.dispatchId),
      transactionId: String(d.transactionId),
      ownerUid: String(d.ownerUid),
      karigarId: String(d.karigarId),
      karigarUid: String(d.karigarUid || ''),
      karigarName: String(d.karigarName),
      metalType: d.metalType === 'SILVER' ? 'SILVER' : 'GOLD',
      itemName: String(d.itemName),
      ornamentName: String(d.ornamentName || ''),
      carat: String(d.carat),
      issuedWeight: Number(d.issuedWeight) || 0,
      notes: String(d.notes || ''),
      transactionDate: String(d.transactionDate || ''),
      status: d.status as MaterialDispatchRecord['status'],
      karigarObservedWeight: Number(d.karigarObservedWeight) || 0,
      weightDifference: Number(d.weightDifference) || 0,
      karigarResponseNote: String(d.karigarResponseNote || ''),
      ownerResolutionNote: String(d.ownerResolutionNote || ''),
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    }),
    (prev, remote) => {
      const map = new Map(prev.dispatches.map((x) => [x.dispatchId, x]));
      for (const r of remote) map.set(r.dispatchId, r);
      return {
        ...prev,
        dispatches: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    },
  );

  attach<KarigarReturnRecord>(
    'returns',
    (d) => ({
      returnId: String(d.returnId),
      ownerUid: String(d.ownerUid),
      karigarId: String(d.karigarId),
      karigarUid: String(d.karigarUid || ''),
      karigarName: String(d.karigarName),
      metalType: d.metalType === 'SILVER' ? 'SILVER' : 'GOLD',
      itemName: String(d.itemName),
      carat: String(d.carat),
      karigarWeight: Number(d.karigarWeight) || 0,
      karigarWastage: Number(d.karigarWastage) || 0,
      karigarNotes: String(d.karigarNotes || ''),
      status: d.status as KarigarReturnRecord['status'],
      ownerVerifiedWeight: Number(d.ownerVerifiedWeight) || 0,
      ownerVerifiedWastage: Number(d.ownerVerifiedWastage) || 0,
      ownerNotes: String(d.ownerNotes || ''),
      linkedTransactionId: String(d.linkedTransactionId || ''),
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    }),
    (prev, remote) => {
      const map = new Map(prev.returns.map((x) => [x.returnId, x]));
      for (const r of remote) map.set(r.returnId, r);
      return {
        ...prev,
        returns: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    },
  );

  attach<MaterialDemandRecord>(
    'demands',
    (d) => ({
      demandId: String(d.demandId),
      ownerUid: String(d.ownerUid),
      karigarId: String(d.karigarId),
      karigarUid: String(d.karigarUid || ''),
      karigarName: String(d.karigarName),
      metalType: d.metalType === 'SILVER' ? 'SILVER' : 'GOLD',
      itemName: String(d.itemName),
      ornamentName: String(d.ornamentName || ''),
      carat: String(d.carat),
      requestedWeight: Number(d.requestedWeight) || 0,
      notes: String(d.notes || ''),
      status: d.status as MaterialDemandRecord['status'],
      ownerNote: String(d.ownerNote || ''),
      linkedDispatchId: String(d.linkedDispatchId || ''),
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    }),
    (prev, remote) => {
      const map = new Map(prev.demands.map((x) => [x.demandId, x]));
      for (const r of remote) map.set(r.demandId, r);
      return {
        ...prev,
        demands: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    },
  );

  attach<SyncNotificationRecord>(
    'notifications',
    (d) => ({
      notifId: String(d.notifId),
      ownerUid: String(d.ownerUid),
      recipientUid: String(d.recipientUid || ''),
      recipientRole: d.recipientRole === 'KARIGAR' ? 'KARIGAR' : 'OWNER',
      karigarId: String(d.karigarId),
      kind: d.kind as SyncNotificationKind,
      title: String(d.title),
      body: String(d.body),
      refId: String(d.refId || ''),
      read: Boolean(d.read),
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    }),
    (prev, remote) => {
      const map = new Map(prev.notifications.map((x) => [x.notifId, x]));
      for (const r of remote) map.set(r.notifId, r);
      return {
        ...prev,
        notifications: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    },
  );

  return () => {
    for (const u of unsubs) u();
  };
}

/**
 * Attaches live Firestore onSnapshot listeners for a bound Karigar device.
 */
export function subscribeKarigarCloudListeners(
  ownerUid: string,
  karigarId: string,
  karigarUid: string,
  onMergedState: (state: KarigarHubState) => void,
): () => void {
  if (!ownerUid || ownerUid === LOCAL_OWNER_UID || !karigarUid) return () => {};
  const unsubs: Unsubscribe[] = [];

  // Listen to own karigar doc (picks up owner photo/name updates)
  unsubs.push(
    onSnapshot(
      doc(db, 'workshops', ownerUid, 'karigars', karigarId),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        const remoteAccount: KarigarAccountSync = {
          karigarId: String(d.karigarId),
          ownerUid: String(d.ownerUid),
          karigarUid: String(d.karigarUid || ''),
          claimedInviteId: String(d.claimedInviteId || ''),
          name: String(d.name),
          mobileNumber: String(d.mobileNumber),
          address: String(d.address || ''),
          photoDataUrl: String(d.photoDataUrl || ''),
          whatsappNumber: String(d.whatsappNumber || ''),
          emailId: String(d.emailId || ''),
          otpActive: Boolean(d.otpActive),
          otpExpiresAt: String(d.otpExpiresAt || ''),
          companyName: '',
          ownerMobile: '',
          ownerEmail: '',
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
        };
        const next = updateLocalHubState((prev) => {
          const exists = prev.karigars.some((k) => k.karigarId === karigarId);
          return {
            ...prev,
            karigars: exists
              ? prev.karigars.map((k) =>
                  k.karigarId === karigarId
                    ? { ...k, ...remoteAccount, companyName: k.companyName || prev.companyName }
                    : k,
                )
              : [...prev.karigars, { ...remoteAccount, companyName: prev.companyName }],
          };
        });
        onMergedState(next);
      },
      (err) => console.warn('Karigar profile listener paused:', err.message),
    ),
  );

  // Listen to dispatches addressed to this karigarUid
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workshops', ownerUid, 'dispatches'), where('karigarUid', '==', karigarUid)),
      (snap) => {
        const remote = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            dispatchId: String(d.dispatchId),
            transactionId: String(d.transactionId),
            ownerUid: String(d.ownerUid),
            karigarId: String(d.karigarId),
            karigarUid: String(d.karigarUid || ''),
            karigarName: String(d.karigarName),
            metalType: d.metalType === 'SILVER' ? ('SILVER' as const) : ('GOLD' as const),
            itemName: String(d.itemName),
            ornamentName: String(d.ornamentName || ''),
            carat: String(d.carat),
            issuedWeight: Number(d.issuedWeight) || 0,
            notes: String(d.notes || ''),
            transactionDate: String(d.transactionDate || ''),
            status: d.status as MaterialDispatchRecord['status'],
            karigarObservedWeight: Number(d.karigarObservedWeight) || 0,
            weightDifference: Number(d.weightDifference) || 0,
            karigarResponseNote: String(d.karigarResponseNote || ''),
            ownerResolutionNote: String(d.ownerResolutionNote || ''),
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        const next = updateLocalHubState((prev) => {
          const map = new Map(prev.dispatches.map((x) => [x.dispatchId, x]));
          for (const r of remote) map.set(r.dispatchId, r);
          return {
            ...prev,
            dispatches: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          };
        });
        onMergedState(next);
      },
      (err) => console.warn('Karigar dispatches listener paused:', err.message),
    ),
  );

  // Listen to returns for this karigarUid
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workshops', ownerUid, 'returns'), where('karigarUid', '==', karigarUid)),
      (snap) => {
        const remote = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            returnId: String(d.returnId),
            ownerUid: String(d.ownerUid),
            karigarId: String(d.karigarId),
            karigarUid: String(d.karigarUid || ''),
            karigarName: String(d.karigarName),
            metalType: d.metalType === 'SILVER' ? ('SILVER' as const) : ('GOLD' as const),
            itemName: String(d.itemName),
            carat: String(d.carat),
            karigarWeight: Number(d.karigarWeight) || 0,
            karigarWastage: Number(d.karigarWastage) || 0,
            karigarNotes: String(d.karigarNotes || ''),
            status: d.status as KarigarReturnRecord['status'],
            ownerVerifiedWeight: Number(d.ownerVerifiedWeight) || 0,
            ownerVerifiedWastage: Number(d.ownerVerifiedWastage) || 0,
            ownerNotes: String(d.ownerNotes || ''),
            linkedTransactionId: String(d.linkedTransactionId || ''),
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        const next = updateLocalHubState((prev) => {
          const map = new Map(prev.returns.map((x) => [x.returnId, x]));
          for (const r of remote) map.set(r.returnId, r);
          return {
            ...prev,
            returns: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          };
        });
        onMergedState(next);
      },
      (err) => console.warn('Karigar returns listener paused:', err.message),
    ),
  );

  // Listen to demands for this karigarUid
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workshops', ownerUid, 'demands'), where('karigarUid', '==', karigarUid)),
      (snap) => {
        const remote = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            demandId: String(d.demandId),
            ownerUid: String(d.ownerUid),
            karigarId: String(d.karigarId),
            karigarUid: String(d.karigarUid || ''),
            karigarName: String(d.karigarName),
            metalType: d.metalType === 'SILVER' ? ('SILVER' as const) : ('GOLD' as const),
            itemName: String(d.itemName),
            ornamentName: String(d.ornamentName || ''),
            carat: String(d.carat),
            requestedWeight: Number(d.requestedWeight) || 0,
            notes: String(d.notes || ''),
            status: d.status as MaterialDemandRecord['status'],
            ownerNote: String(d.ownerNote || ''),
            linkedDispatchId: String(d.linkedDispatchId || ''),
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        const next = updateLocalHubState((prev) => {
          const map = new Map(prev.demands.map((x) => [x.demandId, x]));
          for (const r of remote) map.set(r.demandId, r);
          return {
            ...prev,
            demands: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          };
        });
        onMergedState(next);
      },
      (err) => console.warn('Karigar demands listener paused:', err.message),
    ),
  );

  // Listen to notifications for this karigarUid
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workshops', ownerUid, 'notifications'), where('recipientUid', '==', karigarUid)),
      (snap) => {
        const remote = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            notifId: String(d.notifId),
            ownerUid: String(d.ownerUid),
            recipientUid: String(d.recipientUid || ''),
            recipientRole: 'KARIGAR' as const,
            karigarId: String(d.karigarId),
            kind: d.kind as SyncNotificationKind,
            title: String(d.title),
            body: String(d.body),
            refId: String(d.refId || ''),
            read: Boolean(d.read),
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        });
        const next = updateLocalHubState((prev) => {
          const map = new Map(prev.notifications.map((x) => [x.notifId, x]));
          for (const r of remote) map.set(r.notifId, r);
          return {
            ...prev,
            notifications: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          };
        });
        onMergedState(next);
      },
      (err) => console.warn('Karigar notifications listener paused:', err.message),
    ),
  );

  return () => {
    for (const u of unsubs) u();
  };
}
