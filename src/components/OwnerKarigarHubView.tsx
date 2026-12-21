import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCircle2,
  Cloud,
  CloudOff,
  ExternalLink,
  KeyRound,
  Mail,
  MessageCircle,
  PackageCheck,
  Scale,
  Send,
  Smartphone,
  XCircle,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { DatabaseState, Goldsmith, GoldsmithTransaction } from '../types/models';
import type {
  KarigarAccountSync,
  KarigarHubState,
  KarigarReturnRecord,
  MaterialDemandRecord,
  MaterialDispatchRecord,
} from '../types/karigarSync';
import {
  buildKarigarAppInstallUrl,
  buildMailtoLink,
  buildMaterialIssueAlertText,
  buildReturnVerifiedAlertText,
  buildVerifiedReturnCreditTx,
  buildWhatsAppDeepLink,
} from '../lib/karigarSyncLogic';
import {
  createMaterialDispatchForTx,
  getNotificationPermissionStatus,
  markAllNotificationsRead,
  ownerDecideMaterialDemand,
  ownerVerifyKarigarReturn,
  requestBrowserNotifications,
  resolveDispatchWeightDifference,
} from '../lib/karigarSyncService';
import {
  formatWeight,
  generateDateTimeId,
  getTodayIsoDate,
  isValidDecimalWeightInput,
  parseWeightInput,
  toMilligrams,
} from '../lib/precision';
import { Avatar } from './Avatar';

interface OwnerKarigarHubViewProps {
  db: DatabaseState;
  hub: KarigarHubState;
  cloudUser: User | null;
  onConnectCloudSync: () => Promise<void>;
  onDisconnectCloudSync: () => Promise<void>;
  onOpenKarigarInvite: (gs: Goldsmith, forceNewOtp?: boolean) => Promise<void>;
  onAcceptReturnIntoLedger: (tx: GoldsmithTransaction) => void;
  onApproveDemandIntoLedger: (tx: GoldsmithTransaction) => void;
  onAdjustDispatchTxWeight: (transactionId: string, adjustedWeight: number, resolutionNote: string) => void;
}

type HubTab = 'RETURNS' | 'DISPATCHES' | 'DEMANDS' | 'ALERTS';

export function OwnerKarigarHubView({
  db,
  hub,
  cloudUser,
  onConnectCloudSync,
  onDisconnectCloudSync,
  onOpenKarigarInvite,
  onAcceptReturnIntoLedger,
  onApproveDemandIntoLedger,
  onAdjustDispatchTxWeight,
}: OwnerKarigarHubViewProps) {
  const [activeTab, setActiveTab] = useState<HubTab>('RETURNS');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getNotificationPermissionStatus(),
  );
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Per-return editable verification state (lets Owner modify wastage & weight before accepting!)
  const [returnEdits, setReturnEdits] = useState<
    Record<string, { weight: string; wastage: string; note: string }>
  >({});

  // Per-dispatch weight difference resolution state
  const [dispatchEdits, setDispatchEdits] = useState<
    Record<string, { weight: string; note: string }>
  >({});

  // Per-demand owner note
  const [demandNotes, setDemandNotes] = useState<Record<string, string>>({});

  const karigarMap = useMemo(
    () => new Map<string, KarigarAccountSync>(hub.karigars.map((k) => [k.karigarId, k])),
    [hub.karigars],
  );

  const pendingReturns = useMemo(
    () => hub.returns.filter((r) => r.status === 'PENDING_OWNER_VERIFICATION'),
    [hub.returns],
  );
  const weightDisputes = useMemo(
    () => hub.dispatches.filter((d) => d.status === 'WEIGHT_DIFF_REQUESTED' || d.status === 'REJECTED'),
    [hub.dispatches],
  );
  const pendingDemands = useMemo(
    () => hub.demands.filter((d) => d.status === 'PENDING'),
    [hub.demands],
  );
  const ownerNotifications = useMemo(
    () => hub.notifications.filter((n) => n.recipientRole === 'OWNER'),
    [hub.notifications],
  );
  const unreadNotifCount = useMemo(
    () => ownerNotifications.filter((n) => !n.read).length,
    [ownerNotifications],
  );

  const karigarAppUrl = buildKarigarAppInstallUrl(
    typeof window !== 'undefined' ? window.location.origin : 'https://karatledger.app',
  );

  const getReturnDraft = (ret: KarigarReturnRecord) => {
    return (
      returnEdits[ret.returnId] ?? {
        weight: ret.karigarWeight.toFixed(3),
        wastage: ret.karigarWastage.toFixed(3),
        note: '',
      }
    );
  };

  const setReturnDraft = (
    returnId: string,
    ret: KarigarReturnRecord,
    patch: Partial<{ weight: string; wastage: string; note: string }>,
  ) => {
    setReturnEdits((prev) => ({
      ...prev,
      [returnId]: {
        ...(prev[returnId] ?? {
          weight: ret.karigarWeight.toFixed(3),
          wastage: ret.karigarWastage.toFixed(3),
          note: '',
        }),
        ...patch,
      },
    }));
  };

  const handleAcceptReturn = async (ret: KarigarReturnRecord) => {
    const draft = getReturnDraft(ret);
    const verifiedWeight = parseWeightInput(draft.weight);
    const verifiedWastage = parseWeightInput(draft.wastage);
    if (verifiedWeight === null || verifiedWeight <= 0) {
      setStatusFeedback('Enter a valid verified weight (> 0 g) before accepting.');
      return;
    }
    if (verifiedWastage === null || verifiedWastage < 0) {
      setStatusFeedback('Enter a valid verified wastage (>= 0 g) before accepting.');
      return;
    }

    const creditTx = buildVerifiedReturnCreditTx(
      ret,
      verifiedWeight,
      verifiedWastage,
      draft.note,
      db.goldsmithTransactions.map((t) => t.transactionId),
    );

    onAcceptReturnIntoLedger(creditTx);
    await ownerVerifyKarigarReturn({
      ret,
      decision: 'VERIFIED_ACCEPTED',
      verifiedWeight,
      verifiedWastage,
      ownerNotes: draft.note,
      linkedTransactionId: creditTx.transactionId,
      companyName: db.profile.companyName || 'KaratLedger Workshop',
    });

    const wastageChanged = toMilligrams(verifiedWastage) !== toMilligrams(ret.karigarWastage);
    setStatusFeedback(
      `Accepted ${ret.itemName} from ${ret.karigarName} (${formatWeight(verifiedWeight)}, wastage ${formatWeight(verifiedWastage)}${
        wastageChanged ? ` adjusted from ${formatWeight(ret.karigarWastage)}` : ''
      }) and posted ${creditTx.transactionId} to ledger.`,
    );
  };

  const handleRejectReturn = async (ret: KarigarReturnRecord) => {
    const draft = getReturnDraft(ret);
    await ownerVerifyKarigarReturn({
      ret,
      decision: 'REJECTED',
      verifiedWeight: 0,
      verifiedWastage: 0,
      ownerNotes: draft.note || 'Weight or purity verification failed.',
      linkedTransactionId: '',
      companyName: db.profile.companyName || 'KaratLedger Workshop',
    });
    setStatusFeedback(`Rejected returned item ${ret.itemName} from ${ret.karigarName}.`);
  };

  const getDispatchDraft = (d: MaterialDispatchRecord) => {
    return (
      dispatchEdits[d.dispatchId] ?? {
        weight: (d.karigarObservedWeight > 0 ? d.karigarObservedWeight : d.issuedWeight).toFixed(3),
        note: '',
      }
    );
  };

  const handleResolveWeightDiff = async (d: MaterialDispatchRecord) => {
    const draft = getDispatchDraft(d);
    const resolvedWeight = parseWeightInput(draft.weight);
    if (resolvedWeight === null || resolvedWeight <= 0) {
      setStatusFeedback('Enter a valid adjusted weight (> 0 g).');
      return;
    }
    const note = draft.note.trim() || `Adjusted from ${formatWeight(d.issuedWeight)} to ${formatWeight(resolvedWeight)}`;
    onAdjustDispatchTxWeight(d.transactionId, resolvedWeight, note);
    await resolveDispatchWeightDifference({
      dispatch: d,
      resolvedWeight,
      ownerNote: note,
      companyName: db.profile.companyName || 'KaratLedger Workshop',
    });
    setStatusFeedback(
      `Adjusted ${d.transactionId} weight to ${formatWeight(resolvedWeight)} in ledger and notified ${d.karigarName}.`,
    );
  };

  const handleApproveDemand = async (demand: MaterialDemandRecord) => {
    const gs = db.goldsmiths.find((g) => g.id === demand.karigarId);
    if (!gs) {
      setStatusFeedback('Goldsmith profile not found in ledger.');
      return;
    }
    const txId = generateDateTimeId(
      'GS',
      new Date(),
      db.goldsmithTransactions.map((t) => t.transactionId),
    );
    const ownerNote = demandNotes[demand.demandId]?.trim() || '';
    const debitTx: GoldsmithTransaction = {
      transactionId: txId,
      goldsmithId: gs.id,
      transactionType: 'DEBIT',
      metalType: demand.metalType,
      itemName: demand.itemName,
      ornamentName: demand.ornamentName || undefined,
      workStatus: demand.ornamentName ? 'WIP' : undefined,
      weight: demand.requestedWeight,
      wastageWeight: 0,
      carat: demand.carat,
      notes: ownerNote || demand.notes || 'Issued against Karigar Material Demand',
      transactionDate: getTodayIsoDate(),
      createdAt: new Date().toISOString(),
    };

    onApproveDemandIntoLedger(debitTx);
    const dispatch = await createMaterialDispatchForTx(
      debitTx,
      gs,
      db.profile.companyName || 'KaratLedger Workshop',
    );
    await ownerDecideMaterialDemand({
      demand,
      decision: 'APPROVED_ISSUED',
      ownerNote,
      linkedDispatchId: dispatch.dispatchId,
      companyName: db.profile.companyName || 'KaratLedger Workshop',
    });
    setStatusFeedback(
      `Approved demand & issued ${formatWeight(demand.requestedWeight)} (${demand.carat}) to ${demand.karigarName} (${txId}). Sent to Karigar App for verification.`,
    );
  };

  const handleRejectDemand = async (demand: MaterialDemandRecord) => {
    const ownerNote = demandNotes[demand.demandId]?.trim() || 'Declined by workshop owner.';
    await ownerDecideMaterialDemand({
      demand,
      decision: 'REJECTED',
      ownerNote,
      linkedDispatchId: '',
      companyName: db.profile.companyName || 'KaratLedger Workshop',
    });
    setStatusFeedback(`Declined material demand from ${demand.karigarName}.`);
  };

  const handleToggleCloudSync = async () => {
    setCloudBusy(true);
    setCloudError(null);
    try {
      if (cloudUser) {
        await onDisconnectCloudSync();
      } else {
        await onConnectCloudSync();
      }
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Unable to connect Cloud Sync.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleEnableNotifications = async () => {
    const res = await requestBrowserNotifications();
    setNotifPermission(res);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Two-Way Companion Sync · Material Verification &amp; Karigar Returns
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Karigar App Hub
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={() => void handleEnableNotifications()}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 whitespace-nowrap"
            >
              <BellRing className="w-4 h-4" />
              Enable Phone Alerts
            </button>
          )}
          <button
            type="button"
            disabled={cloudBusy}
            onClick={() => void handleToggleCloudSync()}
            data-testid="owner-cloud-sync-btn"
            className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
              cloudUser
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {cloudUser ? <Cloud className="w-4 h-4 text-emerald-700" /> : <CloudOff className="w-4 h-4 text-slate-500" />}
            {cloudBusy
              ? 'Connecting...'
              : cloudUser
                ? `Cloud Live (${cloudUser.email})`
                : 'Connect Cloud Sync (Google)'}
          </button>
          <a
            href={karigarAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="hub-open-karigar-app-link"
            className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap"
          >
            <Smartphone className="w-4 h-4" />
            Open Karigar App
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {cloudError && (
        <p role="alert" className="text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {cloudError}
        </p>
      )}

      {statusFeedback && (
        <div
          role="status"
          data-testid="hub-status-feedback"
          className="flex items-center justify-between gap-3 text-sm font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5"
        >
          <span>{statusFeedback}</span>
          <button
            type="button"
            onClick={() => setStatusFeedback(null)}
            className="text-xs font-semibold text-emerald-800 underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab('RETURNS')}
          className={`p-4 rounded-2xl border text-left transition-colors ${
            activeTab === 'RETURNS'
              ? 'border-[#8A5D0F] bg-[#FFFDF7]'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Items Sent by Karigar</p>
          <p className="mt-1 text-2xl font-bold font-mono-num text-slate-950" data-testid="hub-pending-returns-count">
            {pendingReturns.length}
          </p>
          <p className="text-[11px] text-[#8A5D0F] font-medium mt-0.5">Awaiting verification</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('DISPATCHES')}
          className={`p-4 rounded-2xl border text-left transition-colors ${
            activeTab === 'DISPATCHES'
              ? 'border-[#8A5D0F] bg-[#FFFDF7]'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Weight Diff / Rejections</p>
          <p className="mt-1 text-2xl font-bold font-mono-num text-slate-950" data-testid="hub-disputes-count">
            {weightDisputes.length}
          </p>
          <p className="text-[11px] text-amber-800 font-medium mt-0.5">Issued material checks</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('DEMANDS')}
          className={`p-4 rounded-2xl border text-left transition-colors ${
            activeTab === 'DEMANDS'
              ? 'border-[#8A5D0F] bg-[#FFFDF7]'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Material Demands</p>
          <p className="mt-1 text-2xl font-bold font-mono-num text-slate-950" data-testid="hub-demands-count">
            {pendingDemands.length}
          </p>
          <p className="text-[11px] text-slate-600 font-medium mt-0.5">Pending requests</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ALERTS')}
          className={`p-4 rounded-2xl border text-left transition-colors ${
            activeTab === 'ALERTS'
              ? 'border-[#8A5D0F] bg-[#FFFDF7]'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Notifications &amp; OTPs</p>
          <p className="mt-1 text-2xl font-bold font-mono-num text-slate-950" data-testid="hub-unread-alerts-count">
            {unreadNotifCount}
          </p>
          <p className="text-[11px] text-slate-600 font-medium mt-0.5">Unread alerts</p>
        </button>
      </div>

      {/* Tab Navigation */}
      <div role="tablist" aria-label="Karigar Hub sections" className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'RETURNS', label: 'Verify Returned Items', count: pendingReturns.length },
            { id: 'DISPATCHES', label: 'Issued Material Checks', count: weightDisputes.length },
            { id: 'DEMANDS', label: 'Material Demands', count: pendingDemands.length },
            { id: 'ALERTS', label: 'Alerts & Karigar OTPs', count: unreadNotifCount },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            data-testid={`hub-tab-${tab.id.toLowerCase()}`}
            className={`inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
            {tab.count > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono-num font-bold ${
                  activeTab === tab.id ? 'bg-amber-400 text-slate-950' : 'bg-amber-100 text-amber-900'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: VERIFY ITEMS SENT BY KARIGAR (Editable Wastage & Weight Before Accept!) */}
      {activeTab === 'RETURNS' && (
        <div className="space-y-4">
          {hub.returns.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <PackageCheck className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">No items sent by karigars yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                When a karigar sends a finished ornament or metal return from the Karigar App, it appears here immediately so you can verify weight, adjust wastage, and accept it into the ledger.
              </p>
            </div>
          ) : (
            hub.returns.map((ret) => {
              const draft = getReturnDraft(ret);
              const karigarAccount = karigarMap.get(ret.karigarId);
              const isPending = ret.status === 'PENDING_OWNER_VERIFICATION';
              const draftWastageNum = parseWeightInput(draft.wastage);
              const wastageEdited =
                isPending &&
                draftWastageNum !== null &&
                toMilligrams(draftWastageNum) !== toMilligrams(ret.karigarWastage);
              const waAlert =
                !isPending && ret.status === 'VERIFIED_ACCEPTED' && (karigarAccount?.whatsappNumber || karigarAccount?.mobileNumber)
                  ? buildWhatsAppDeepLink(
                      karigarAccount.whatsappNumber || karigarAccount.mobileNumber,
                      buildReturnVerifiedAlertText(db.profile.companyName || 'KaratLedger', ret),
                    )
                  : '';
              const emailAlert =
                !isPending && ret.status === 'VERIFIED_ACCEPTED' && karigarAccount?.emailId
                  ? buildMailtoLink(
                      karigarAccount.emailId,
                      `Verified Return: ${ret.itemName} (${ret.carat})`,
                      buildReturnVerifiedAlertText(db.profile.companyName || 'KaratLedger', ret),
                    )
                  : '';

              return (
                <div
                  key={ret.returnId}
                  data-testid={`owner-return-card-${ret.returnId}`}
                  className={`bg-white rounded-2xl border p-5 space-y-4 ${
                    isPending ? 'border-[#D9B66A] shadow-sm' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            ret.metalType === 'GOLD'
                              ? 'bg-[#FFF3D6] text-[#7A520D]'
                              : 'bg-slate-200 text-slate-800'
                          }`}
                        >
                          {ret.metalType}
                        </span>
                        <h3 className="text-base font-bold text-slate-950">
                          {ret.itemName} · {ret.carat}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            isPending
                              ? 'bg-amber-100 text-amber-900'
                              : ret.status === 'VERIFIED_ACCEPTED'
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {isPending
                            ? 'Pending Owner Verification'
                            : ret.status === 'VERIFIED_ACCEPTED'
                              ? 'Verified & Accepted'
                              : 'Rejected'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        Sent by <strong>{ret.karigarName}</strong> · {new Date(ret.createdAt).toLocaleString()}
                      </p>
                      {ret.karigarNotes && (
                        <p className="text-xs text-slate-500 mt-1">Karigar Note: {ret.karigarNotes}</p>
                      )}
                    </div>

                    <div className="text-right font-mono-num">
                      <p className="text-xs text-slate-500">Karigar Claimed</p>
                      <p className="text-sm font-bold text-slate-950">
                        Wt: {formatWeight(ret.karigarWeight)}
                      </p>
                      <p className="text-xs font-semibold text-amber-800">
                        Wastage: {formatWeight(ret.karigarWastage)}
                      </p>
                    </div>
                  </div>

                  {isPending ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                      <p className="text-xs font-semibold text-slate-800">
                        Owner Verification — Edit Wastage or Weight Before Accepting
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label
                            htmlFor={`verify-wt-${ret.returnId}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Verified Weight (g)
                          </label>
                          <input
                            id={`verify-wt-${ret.returnId}`}
                            type="text"
                            inputMode="decimal"
                            data-testid={`owner-verify-weight-${ret.returnId}`}
                            value={draft.weight}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setReturnDraft(ret.returnId, ret, { weight: e.target.value });
                              }
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white font-mono-num text-sm focus:outline-none focus:border-slate-900"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`verify-wastage-${ret.returnId}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Verified Wastage (g) {wastageEdited && <span className="text-[#8A5D0F]">(Edited)</span>}
                          </label>
                          <input
                            id={`verify-wastage-${ret.returnId}`}
                            type="text"
                            inputMode="decimal"
                            data-testid={`owner-verify-wastage-${ret.returnId}`}
                            value={draft.wastage}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setReturnDraft(ret.returnId, ret, { wastage: e.target.value });
                              }
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-[#D4B06A] bg-[#FFFDF7] font-mono-num text-sm font-semibold focus:outline-none focus:border-[#8A5D0F]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`verify-note-${ret.returnId}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Verification Note (Optional)
                          </label>
                          <input
                            id={`verify-note-${ret.returnId}`}
                            type="text"
                            placeholder="e.g., Adjusted wastage after check"
                            value={draft.note}
                            onChange={(e) => setReturnDraft(ret.returnId, ret, { note: e.target.value })}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleRejectReturn(ret)}
                          data-testid={`owner-reject-return-${ret.returnId}`}
                          className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-xl border border-red-300 bg-white text-red-700 text-xs font-semibold hover:bg-red-50"
                        >
                          <XCircle className="w-4 h-4" />
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAcceptReturn(ret)}
                          data-testid={`owner-accept-return-${ret.returnId}`}
                          className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Verify &amp; Accept into Ledger
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                      <div className="space-y-0.5">
                        {ret.status === 'VERIFIED_ACCEPTED' ? (
                          <p className="text-emerald-900 font-medium font-mono-num">
                            Final Verified: Wt {formatWeight(ret.ownerVerifiedWeight)} · Wastage{' '}
                            {formatWeight(ret.ownerVerifiedWastage)}
                            {ret.linkedTransactionId ? ` · Ledger ${ret.linkedTransactionId}` : ''}
                          </p>
                        ) : (
                          <p className="text-red-800 font-medium">
                            Rejected: {ret.ownerNotes || 'Declined by owner'}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {waAlert && (
                          <a
                            href={waAlert}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp Receipt
                          </a>
                        )}
                        {emailAlert && (
                          <a
                            href={emailAlert}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold hover:bg-slate-100"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Email Receipt
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: ISSUED MATERIAL DISPATCHES & WEIGHT DIFFERENCE RESOLUTION */}
      {activeTab === 'DISPATCHES' && (
        <div className="space-y-4">
          {hub.dispatches.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <Scale className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">No material dispatches tracked yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Whenever you issue metal (Debit) to a goldsmith in the Goldsmiths Ledger, a live verification notification is automatically sent to their Karigar App.
              </p>
            </div>
          ) : (
            hub.dispatches.map((d) => {
              const karigarAcc = karigarMap.get(d.karigarId);
              const draft = getDispatchDraft(d);
              const isDispute = d.status === 'WEIGHT_DIFF_REQUESTED';
              const waDispatchLink =
                karigarAcc && (karigarAcc.whatsappNumber || karigarAcc.mobileNumber)
                  ? buildWhatsAppDeepLink(
                      karigarAcc.whatsappNumber || karigarAcc.mobileNumber,
                      buildMaterialIssueAlertText(db.profile.companyName || 'KaratLedger', d),
                    )
                  : '';

              return (
                <div
                  key={d.dispatchId}
                  data-testid={`owner-dispatch-card-${d.dispatchId}`}
                  className={`bg-white rounded-2xl border p-5 space-y-3 ${
                    isDispute
                      ? 'border-amber-400 bg-[#FFFDF7]'
                      : d.status === 'REJECTED'
                        ? 'border-red-300'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-xs font-semibold text-slate-500">
                          {d.transactionId}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            d.metalType === 'GOLD'
                              ? 'bg-[#FFF3D6] text-[#7A520D]'
                              : 'bg-slate-200 text-slate-800'
                          }`}
                        >
                          {d.metalType} · {d.carat}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            d.status === 'ACCEPTED' || d.status === 'WEIGHT_ADJUSTED'
                              ? 'bg-emerald-100 text-emerald-900'
                              : d.status === 'WEIGHT_DIFF_REQUESTED'
                                ? 'bg-amber-100 text-amber-900'
                                : d.status === 'REJECTED'
                                  ? 'bg-red-100 text-red-900'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {d.status === 'PENDING_ACCEPTANCE'
                            ? 'Waiting Karigar Check'
                            : d.status === 'ACCEPTED'
                              ? 'Accepted by Karigar'
                              : d.status === 'WEIGHT_DIFF_REQUESTED'
                                ? 'Weight Difference Requested'
                                : d.status === 'WEIGHT_ADJUSTED'
                                  ? 'Weight Adjusted & Resolved'
                                  : 'Rejected by Karigar'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-950 mt-1">
                        {d.karigarName} — {d.itemName}
                        {d.ornamentName ? ` (${d.ornamentName})` : ''}
                      </h3>
                      {d.karigarResponseNote && (
                        <p className="text-xs text-slate-700 mt-1">
                          <strong>Karigar Note:</strong> {d.karigarResponseNote}
                        </p>
                      )}
                    </div>

                    <div className="text-right font-mono-num">
                      <p className="text-xs text-slate-500">Issued Weight</p>
                      <p className="text-base font-bold text-slate-950">{formatWeight(d.issuedWeight)}</p>
                      {d.status === 'WEIGHT_DIFF_REQUESTED' && (
                        <p className="text-xs font-semibold text-amber-800 mt-0.5">
                          Karigar Scale: {formatWeight(d.karigarObservedWeight)} (Diff {formatWeight(d.weightDifference)})
                        </p>
                      )}
                    </div>
                  </div>

                  {isDispute && (
                    <div className="rounded-xl border border-amber-300 bg-white p-4 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <AlertTriangle className="w-4 h-4" />
                        Resolve Weight Difference &amp; Update Ledger Entry
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`resolve-wt-${d.dispatchId}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Final Agreed Weight (g)
                          </label>
                          <input
                            id={`resolve-wt-${d.dispatchId}`}
                            type="text"
                            inputMode="decimal"
                            data-testid={`owner-resolve-weight-${d.dispatchId}`}
                            value={draft.weight}
                            onChange={(e) => {
                              if (isValidDecimalWeightInput(e.target.value)) {
                                setDispatchEdits((prev) => ({
                                  ...prev,
                                  [d.dispatchId]: { ...draft, weight: e.target.value },
                                }));
                              }
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 font-mono-num text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`resolve-note-${d.dispatchId}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Resolution Note
                          </label>
                          <input
                            id={`resolve-note-${d.dispatchId}`}
                            type="text"
                            placeholder="e.g., Re-weighed and agreed"
                            value={draft.note}
                            onChange={(e) =>
                              setDispatchEdits((prev) => ({
                                ...prev,
                                [d.dispatchId]: { ...draft, note: e.target.value },
                              }))
                            }
                            className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleResolveWeightDiff(d)}
                          data-testid={`owner-resolve-btn-${d.dispatchId}`}
                          className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Accept &amp; Update Ledger Weight
                        </button>
                      </div>
                    </div>
                  )}

                  {d.status === 'PENDING_ACCEPTANCE' && waDispatchLink && (
                    <div className="flex justify-end pt-1">
                      <a
                        href={waDispatchLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Notify on WhatsApp
                      </a>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: MATERIAL DEMANDS RAISED BY KARIGARS */}
      {activeTab === 'DEMANDS' && (
        <div className="space-y-4">
          {hub.demands.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <Send className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">No material demands raised yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Karigars can request gold or silver metal of a specific caratage and weight directly from the Karigar App. Approve any demand in one tap to issue it straight into your ledger.
              </p>
            </div>
          ) : (
            hub.demands.map((demand) => {
              const isPending = demand.status === 'PENDING';
              return (
                <div
                  key={demand.demandId}
                  data-testid={`owner-demand-card-${demand.demandId}`}
                  className={`bg-white rounded-2xl border p-5 space-y-3 ${
                    isPending ? 'border-[#D9B66A]' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            demand.metalType === 'GOLD'
                              ? 'bg-[#FFF3D6] text-[#7A520D]'
                              : 'bg-slate-200 text-slate-800'
                          }`}
                        >
                          {demand.metalType} · {demand.carat}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            isPending
                              ? 'bg-amber-100 text-amber-900'
                              : demand.status === 'APPROVED_ISSUED'
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {isPending
                            ? 'Pending Approval'
                            : demand.status === 'APPROVED_ISSUED'
                              ? 'Approved & Issued'
                              : 'Declined'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-950 mt-1">
                        {demand.karigarName} requests {formatWeight(demand.requestedWeight)} ({demand.itemName})
                      </h3>
                      {demand.ornamentName && (
                        <p className="text-xs font-medium text-[#8A5D0F] mt-0.5">
                          For Ornament: {demand.ornamentName}
                        </p>
                      )}
                      {demand.notes && (
                        <p className="text-xs text-slate-600 mt-1">Note: {demand.notes}</p>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {new Date(demand.createdAt).toLocaleString()}
                    </p>
                  </div>

                  {isPending && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2 border-t border-slate-100">
                      <input
                        type="text"
                        placeholder="Optional owner note..."
                        value={demandNotes[demand.demandId] ?? ''}
                        onChange={(e) =>
                          setDemandNotes((prev) => ({ ...prev, [demand.demandId]: e.target.value }))
                        }
                        className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRejectDemand(demand)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl border border-red-300 text-red-700 text-xs font-semibold hover:bg-red-50"
                        >
                          Decline
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApproveDemand(demand)}
                          data-testid={`owner-approve-demand-${demand.demandId}`}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          Approve &amp; Issue Material
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: LIVE ALERTS & KARIGAR ACCESS / OTP ROSTER */}
      {activeTab === 'ALERTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Owner Notifications */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#8A5D0F]" />
                <h2 className="text-sm font-bold text-slate-950">Owner Notifications</h2>
              </div>
              {unreadNotifCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead('OWNER')}
                  className="text-xs font-semibold text-[#8A5D0F] hover:underline"
                >
                  Mark all read
                </button>
              )}
            </div>
            {ownerNotifications.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">No notifications yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                {ownerNotifications.map((n) => (
                  <li
                    key={n.notifId}
                    className={`p-4 ${n.read ? 'bg-white' : 'bg-[#FFFDF7]'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-slate-950">{n.title}</p>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap">
                        {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Registered Karigars App Access Roster */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-950">Karigar App Logins &amp; OTPs</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Send install link, phone Login ID, and OTP via SMS or WhatsApp
              </p>
            </div>
            {db.goldsmiths.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">
                Add a goldsmith first to generate their Karigar App OTP.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                {db.goldsmiths.map((gs) => {
                  const synced = karigarMap.get(gs.id);
                  return (
                    <li key={gs.id} className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={gs.photoDataUrl} name={gs.name} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-950 truncate">{gs.name}</p>
                          <p className="text-xs font-mono-num text-slate-500">{gs.mobileNumber}</p>
                          {(synced?.whatsappNumber || synced?.emailId) && (
                            <p className="text-[10px] text-emerald-800 truncate mt-0.5">
                              {synced.whatsappNumber ? `WA: ${synced.whatsappNumber}` : ''}
                              {synced.whatsappNumber && synced.emailId ? ' · ' : ''}
                              {synced.emailId ? synced.emailId : ''}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onOpenKarigarInvite(gs, false)}
                        data-testid={`hub-karigar-otp-btn-${gs.id}`}
                        className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DFC07A] bg-[#FFFBF0] text-xs font-semibold text-[#7A520D] hover:bg-[#FEF3D6] shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        OTP / Invite
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
