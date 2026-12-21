import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Cog,
  LayoutDashboard,
  Lock,
  Scissors,
  Settings,
  Smartphone,
  Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppRoute,
  BackupSettings,
  CompanyProfile,
  DatabaseState,
  DieCutter,
  DieCuttingRecord,
  Goldsmith,
  GoldsmithTransaction,
  MachiningRecord,
  MachiningShop,
  MetalType,
  PrintReportRequest,
  SecurityMode,
} from './types/models';
import {
  DEFAULT_BACKUP_SETTINGS,
  hydrateFromIndexedDB,
  loadDatabaseSync,
  loadDemoDatabase,
  normalizeState,
  persistDatabase,
  resetToBlankDatabase,
} from './db/store';
import { createDemoSeedState } from './db/seed';
import { OnboardingFlow } from './components/OnboardingFlow';
import { LockScreen } from './components/LockScreen';
import { DashboardView } from './components/DashboardView';
import { GoldsmithsView } from './components/GoldsmithsView';
import { DieCuttingView } from './components/DieCuttingView';
import { MachiningEnamelView } from './components/MachiningEnamelView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { PrintModal } from './components/PrintModal';
import { OwnerKarigarHubView } from './components/OwnerKarigarHubView';
import { KarigarInviteModal } from './components/KarigarInviteModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import type { KarigarAccountSync, KarigarHubState } from './types/karigarSync';
import {
  signInWithGoogleForSync,
  signOutCloudSync,
  subscribeFirebaseAuth,
  testFirestoreConnection,
} from './lib/firebase';
import {
  createMaterialDispatchForTx,
  loadLocalHubState,
  mirrorOwnerDatabaseToLocalHub,
  subscribeLocalHubChanges,
  subscribeOwnerCloudListeners,
  syncOwnerWorkshopToCloud,
  triggerDeviceNotification,
  upsertKarigarAndIssueOtp,
} from './lib/karigarSyncService';

const SESSION_UNLOCK_KEY = 'karatledger_session_unlocked';

function getAutostartFlag(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('autostart') === '1';
}

interface NavDestination {
  id: AppRoute;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}

const RAIL_DESTINATIONS: NavDestination[] = [
  { id: 'DASHBOARD', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'GOLDSMITHS', label: 'Goldsmiths', shortLabel: 'Karigars', icon: Users },
  { id: 'KARIGAR_HUB', label: 'Karigar App Hub', shortLabel: 'App Hub', icon: Smartphone },
  { id: 'DIE_CUTTING', label: 'Die Cutting', shortLabel: 'Die Cut', icon: Scissors },
  { id: 'MACHINING', label: 'Machining & Enamel', shortLabel: 'Machine', icon: Cog },
  { id: 'PROFILE', label: 'Company Profile', shortLabel: 'Profile', icon: Building2 },
  { id: 'SETTINGS', label: 'Master Settings', shortLabel: 'Settings', icon: Settings },
];

// Compact 4-item bottom bar on smartphones (Karigar Hub also accessible from top bell icon)
const MOBILE_BOTTOM_TABS: NavDestination[] = [
  RAIL_DESTINATIONS[0],
  RAIL_DESTINATIONS[1],
  RAIL_DESTINATIONS[2],
  RAIL_DESTINATIONS[4],
];

export default function App() {
  const autostart = getAutostartFlag();

  const [db, setDb] = useState<DatabaseState>(() => {
    const existing = loadDatabaseSync();
    if (autostart) {
      if (existing.profile.onboardingStep !== 'COMPLETE') {
        return loadDemoDatabase();
      }
      return existing;
    }
    return existing;
  });

  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => {
    if (autostart) return true;
    try {
      return window.sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [route, setRoute] = useState<AppRoute>('DASHBOARD');
  const [activeMetal, setActiveMetal] = useState<MetalType>('GOLD');
  const [selectedGoldsmithId, setSelectedGoldsmithId] = useState<string | null>(null);
  const [printRequest, setPrintRequest] = useState<PrintReportRequest | null>(null);
  const [hub, setHub] = useState<KarigarHubState>(() => loadLocalHubState());
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [inviteModalState, setInviteModalState] = useState<{
    account: KarigarAccountSync;
    otp: string;
    isNew: boolean;
  } | null>(null);
  const seenOwnerNotifsRef = useRef<Set<string>>(new Set());

  // Hydrate from IndexedDB on mount if localStorage was empty
  useEffect(() => {
    let active = true;
    void hydrateFromIndexedDB().then((idbState) => {
      if (!active || !idbState) return;
      setDb((current) => {
        if (current.profile.onboardingStep === 'OTP' && idbState.profile.onboardingStep !== 'OTP') {
          return idbState;
        }
        return current;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Validate Firestore reachability on startup and track Firebase Auth state
  useEffect(() => {
    void testFirestoreConnection();
    return subscribeFirebaseAuth((user) => {
      setCloudUser(user && user.emailVerified ? user : null);
    });
  }, []);

  // Mirror Owner database into local real-time Karigar Hub whenever goldsmiths/profile/catalog change
  useEffect(() => {
    if (db.profile.onboardingStep !== 'COMPLETE') return;
    const synced = mirrorOwnerDatabaseToLocalHub(db);
    setHub(synced);
  }, [db.profile.onboardingStep, db.profile.companyName, db.profile.mobileNumber, db.goldsmiths, db.masterItems, db.masterCaratages]);

  // Listen for real-time updates coming from Karigar App (local BroadcastChannel/storage)
  useEffect(() => {
    return subscribeLocalHubChanges((next) => {
      setHub(next);
    });
  }, []);

  // Attach live Firestore cloud listeners when Owner is signed in with verified Google Auth
  useEffect(() => {
    if (!cloudUser?.emailVerified || db.profile.onboardingStep !== 'COMPLETE') return;
    void syncOwnerWorkshopToCloud(db).catch(() => {});
    return subscribeOwnerCloudListeners(cloudUser.uid, (merged) => {
      setHub(merged);
    });
  }, [cloudUser, db.profile.onboardingStep]);

  // Pull back Karigar-edited address / WhatsApp / Email into Owner's goldsmith roster
  useEffect(() => {
    if (hub.karigars.length === 0) return;
    setDb((prev) => {
      let changed = false;
      const hubById = new Map(hub.karigars.map((k) => [k.karigarId, k]));
      const updatedGoldsmiths = prev.goldsmiths.map((gs) => {
        const synced = hubById.get(gs.id);
        if (!synced) return gs;
        const nextAddr = synced.address || gs.address;
        const nextWa = synced.whatsappNumber || gs.whatsappNumber || '';
        const nextEmail = synced.emailId || gs.emailId || '';
        if (
          nextAddr !== gs.address ||
          nextWa !== (gs.whatsappNumber || '') ||
          nextEmail !== (gs.emailId || '')
        ) {
          changed = true;
          return {
            ...gs,
            address: nextAddr,
            whatsappNumber: nextWa || undefined,
            emailId: nextEmail || undefined,
          };
        }
        return gs;
      });
      if (!changed) return prev;
      const nextState = { ...prev, goldsmiths: updatedGoldsmiths };
      persistDatabase(nextState);
      return nextState;
    });
  }, [hub.karigars]);

  // Trigger native device notifications on new Owner alerts from Karigar App
  useEffect(() => {
    const ownerNotifs = hub.notifications.filter((n) => n.recipientRole === 'OWNER');
    if (seenOwnerNotifsRef.current.size === 0) {
      for (const n of ownerNotifs) seenOwnerNotifsRef.current.add(n.notifId);
      return;
    }
    for (const n of ownerNotifs) {
      if (!seenOwnerNotifsRef.current.has(n.notifId)) {
        seenOwnerNotifsRef.current.add(n.notifId);
        if (!n.read) {
          triggerDeviceNotification(n.title, n.body, n.notifId);
        }
      }
    }
  }, [hub.notifications]);

  const ownerPendingHubCount = useMemo(() => {
    const pendingReturns = hub.returns.filter((r) => r.status === 'PENDING_OWNER_VERIFICATION').length;
    const disputes = hub.dispatches.filter(
      (d) => d.status === 'WEIGHT_DIFF_REQUESTED' || d.status === 'REJECTED',
    ).length;
    const pendingDemands = hub.demands.filter((d) => d.status === 'PENDING').length;
    return pendingReturns + disputes + pendingDemands;
  }, [hub.returns, hub.dispatches, hub.demands]);

  const updateDb = useCallback((updater: (prev: DatabaseState) => DatabaseState) => {
    setDb((prev) => {
      const next = updater(prev);
      persistDatabase(next);
      return next;
    });
  }, []);

  const unlockSession = useCallback(() => {
    setIsUnlocked(true);
    try {
      window.sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
    } catch {
      // ignore sessionStorage error
    }
  }, []);

  const lockSession = useCallback(() => {
    setIsUnlocked(false);
    try {
      window.sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Master List CRUD handlers (shared by Onboarding Step 3 and Settings)
  const handleAddMasterItem = useCallback(
    (rawName: string): string | null => {
      const name = rawName.trim();
      if (!name) return 'Enter an item name.';
      const dup = db.masterItems.some((i) => i.name.toLowerCase() === name.toLowerCase());
      if (dup) return `"${name}" already exists.`;
      updateDb((prev) => ({
        ...prev,
        masterItems: [
          ...prev.masterItems,
          { id: `item-${Date.now()}`, name, createdAt: new Date().toISOString() },
        ],
      }));
      return null;
    },
    [db.masterItems, updateDb],
  );

  const handleUpdateMasterItem = useCallback(
    (id: string, rawName: string): string | null => {
      const name = rawName.trim();
      if (!name) return 'Item name cannot be empty.';
      const dup = db.masterItems.some(
        (i) => i.id !== id && i.name.toLowerCase() === name.toLowerCase(),
      );
      if (dup) return `"${name}" already exists.`;
      updateDb((prev) => ({
        ...prev,
        masterItems: prev.masterItems.map((i) => (i.id === id ? { ...i, name } : i)),
      }));
      return null;
    },
    [db.masterItems, updateDb],
  );

  const handleDeleteMasterItem = useCallback(
    (id: string) => {
      updateDb((prev) => ({
        ...prev,
        masterItems: prev.masterItems.filter((i) => i.id !== id),
      }));
    },
    [updateDb],
  );

  const handleAddMasterCaratage = useCallback(
    (rawName: string, metalType: MetalType, purityPercent: number): string | null => {
      const name = rawName.trim();
      if (!name) return 'Enter a caratage or purity name.';
      const dup = db.masterCaratages.some(
        (c) => c.metalType === metalType && c.name.toLowerCase() === name.toLowerCase(),
      );
      if (dup) return `"${name}" already exists for ${metalType}.`;
      updateDb((prev) => ({
        ...prev,
        masterCaratages: [
          ...prev.masterCaratages,
          {
            id: `carat-${Date.now()}`,
            name,
            metalType,
            purityPercent,
            createdAt: new Date().toISOString(),
          },
        ],
      }));
      return null;
    },
    [db.masterCaratages, updateDb],
  );

  const handleUpdateMasterCaratage = useCallback(
    (id: string, rawName: string, metalType: MetalType, purityPercent: number): string | null => {
      const name = rawName.trim();
      if (!name) return 'Caratage name cannot be empty.';
      if (!Number.isFinite(purityPercent) || purityPercent <= 0 || purityPercent > 100) {
        return 'Purity % must be between 0.1 and 100.';
      }
      updateDb((prev) => ({
        ...prev,
        masterCaratages: prev.masterCaratages.map((c) =>
          c.id === id ? { ...c, name, metalType, purityPercent } : c,
        ),
      }));
      return null;
    },
    [updateDb],
  );

  const handleDeleteMasterCaratage = useCallback(
    (id: string) => {
      updateDb((prev) => ({
        ...prev,
        masterCaratages: prev.masterCaratages.filter((c) => c.id !== id),
      }));
    },
    [updateDb],
  );

  // Onboarding Flow Handlers
  const handleVerifiedOtp = (mobileNumber: string) => {
    updateDb((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        mobileNumber,
        onboardingStep: 'PROFILE',
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const handleSaveInitialProfile = (updates: {
    companyName: string;
    businessAddress: string;
    mobileNumber: string;
    emailAddress: string;
    securityMode: SecurityMode;
    pinCode: string;
  }) => {
    updateDb((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        ...updates,
        onboardingStep: 'SETTINGS',
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const handleCompleteOnboarding = (withDemoData: boolean) => {
    if (withDemoData) {
      updateDb((prev) => {
        const seeded = createDemoSeedState({
          ...prev.profile,
          onboardingStep: 'COMPLETE',
        });
        return {
          ...seeded,
          masterItems: prev.masterItems,
          masterCaratages: prev.masterCaratages,
        };
      });
    } else {
      updateDb((prev) => ({
        ...prev,
        profile: {
          ...prev.profile,
          onboardingStep: 'COMPLETE',
          updatedAt: new Date().toISOString(),
        },
      }));
    }
    unlockSession();
    setRoute('DASHBOARD');
  };

  const handleLoadDemoWorkshop = () => {
    const seeded = loadDemoDatabase();
    setDb(seeded);
    unlockSession();
    setRoute('DASHBOARD');
  };

  // Module CRUD Handlers
  const handleOpenKarigarInvite = useCallback(
    async (gs: Goldsmith, forceNewOtp: boolean = false, isNew: boolean = false) => {
      const { account, otp } = await upsertKarigarAndIssueOtp(gs, db, forceNewOtp);
      setHub(loadLocalHubState());
      setInviteModalState({ account, otp, isNew });
    },
    [db],
  );

  const handleSaveGoldsmith = (gs: Goldsmith, isEdit: boolean) => {
    updateDb((prev) => ({
      ...prev,
      goldsmiths: isEdit
        ? prev.goldsmiths.map((g) => (g.id === gs.id ? gs : g))
        : [...prev.goldsmiths, gs],
    }));
    if (!isEdit) {
      // Automatically generate OTP & open SMS/WhatsApp invite modal when a new goldsmith is created
      void handleOpenKarigarInvite(gs, true, true);
    } else {
      // Keep owner-supplied photo/phone/name synced to Karigar App
      void upsertKarigarAndIssueOtp(gs, db, false).then(() => setHub(loadLocalHubState()));
    }
  };

  const handleDeleteGoldsmith = (id: string): string | null => {
    const hasTx = db.goldsmithTransactions.some((t) => t.goldsmithId === id);
    if (hasTx) {
      return 'Cannot delete a goldsmith with existing ledger transactions (foreign-key integrity).';
    }
    updateDb((prev) => ({
      ...prev,
      goldsmiths: prev.goldsmiths.filter((g) => g.id !== id),
    }));
    if (selectedGoldsmithId === id) {
      setSelectedGoldsmithId(null);
    }
    return null;
  };

  const handleAddGoldsmithTx = (tx: GoldsmithTransaction) => {
    updateDb((prev) => ({
      ...prev,
      goldsmithTransactions: [...prev.goldsmithTransactions, tx],
    }));
    // Whenever Owner issues material (DEBIT) to a Karigar, push a live dispatch notification to Karigar App
    if (tx.transactionType === 'DEBIT') {
      const gs = db.goldsmiths.find((g) => g.id === tx.goldsmithId);
      if (gs) {
        void createMaterialDispatchForTx(
          tx,
          gs,
          db.profile.companyName || 'KaratLedger Workshop',
        ).then(() => setHub(loadLocalHubState()));
      }
    }
  };

  const handleAdjustDispatchTxWeight = (
    transactionId: string,
    adjustedWeight: number,
    resolutionNote: string,
  ) => {
    updateDb((prev) => ({
      ...prev,
      goldsmithTransactions: prev.goldsmithTransactions.map((t) =>
        t.transactionId === transactionId
          ? {
              ...t,
              weight: adjustedWeight,
              notes: [t.notes, resolutionNote].filter(Boolean).join(' · '),
            }
          : t,
      ),
    }));
  };

  const handleConnectCloudSync = async () => {
    const user = await signInWithGoogleForSync(db.profile.emailAddress);
    if (user.emailVerified) {
      setCloudUser(user);
      await syncOwnerWorkshopToCloud(db);
      for (const gs of db.goldsmiths) {
        await upsertKarigarAndIssueOtp(gs, db, false);
      }
      setHub(loadLocalHubState());
    }
  };

  const handleDisconnectCloudSync = async () => {
    await signOutCloudSync();
    setCloudUser(null);
  };

  const handleToggleKarigarWorkStatus = (transactionId: string) => {
    updateDb((prev) => ({
      ...prev,
      goldsmithTransactions: prev.goldsmithTransactions.map((t) =>
        t.transactionId === transactionId && t.transactionType === 'DEBIT'
          ? { ...t, workStatus: t.workStatus === 'FINISHED' ? 'WIP' : 'FINISHED' }
          : t,
      ),
    }));
  };

  const handleDeleteGoldsmithTx = (transactionId: string) => {
    updateDb((prev) => ({
      ...prev,
      goldsmithTransactions: prev.goldsmithTransactions.filter(
        (t) => t.transactionId !== transactionId,
      ),
    }));
  };

  const handleAddDieCutter = (rawName: string): { cutter?: DieCutter; error?: string } => {
    const name = rawName.trim();
    if (!name) return { error: "Enter a die cutter's name." };
    const dup = db.dieCutters.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (dup) return { error: `"${name}" is already in the die cutters list.` };
    const cutter: DieCutter = {
      id: `dc-${Date.now()}`,
      name,
      createdAt: new Date().toISOString(),
    };
    updateDb((prev) => ({
      ...prev,
      dieCutters: [...prev.dieCutters, cutter],
    }));
    return { cutter };
  };

  const handleAddDieCuttingRecord = (rec: DieCuttingRecord) => {
    updateDb((prev) => ({
      ...prev,
      dieCuttingRecords: [rec, ...prev.dieCuttingRecords],
    }));
  };

  const handleCompleteDieCuttingRecord = (completed: DieCuttingRecord) => {
    updateDb((prev) => ({
      ...prev,
      dieCuttingRecords: prev.dieCuttingRecords.map((r) =>
        r.transactionId === completed.transactionId ? completed : r,
      ),
    }));
  };

  const handleDeleteDieCuttingRecord = (transactionId: string) => {
    updateDb((prev) => ({
      ...prev,
      dieCuttingRecords: prev.dieCuttingRecords.filter((r) => r.transactionId !== transactionId),
    }));
  };

  const handleAddMachiningShop = (rawName: string): { shop?: MachiningShop; error?: string } => {
    const name = rawName.trim();
    if (!name) return { error: 'Enter a machining shop name.' };
    const dup = db.machiningShops.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (dup) return { error: `"${name}" is already in the machining shops list.` };
    const shop: MachiningShop = {
      id: `ms-${Date.now()}`,
      name,
      createdAt: new Date().toISOString(),
    };
    updateDb((prev) => ({
      ...prev,
      machiningShops: [...prev.machiningShops, shop],
    }));
    return { shop };
  };

  const handleAddMachiningRecord = (rec: MachiningRecord) => {
    updateDb((prev) => ({
      ...prev,
      machiningRecords: [rec, ...prev.machiningRecords],
    }));
  };

  const handleCompleteMachiningRecord = (completed: MachiningRecord) => {
    updateDb((prev) => ({
      ...prev,
      machiningRecords: prev.machiningRecords.map((r) =>
        r.transactionId === completed.transactionId ? completed : r,
      ),
    }));
  };

  const handleDeleteMachiningRecord = (transactionId: string) => {
    updateDb((prev) => ({
      ...prev,
      machiningRecords: prev.machiningRecords.filter((r) => r.transactionId !== transactionId),
    }));
  };

  const handleUpdateProfile = (updates: Partial<CompanyProfile>) => {
    updateDb((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        ...updates,
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const handleUpdateBackupSettings = useCallback(
    (updates: Partial<BackupSettings>) => {
      updateDb((prev) => ({
        ...prev,
        backupSettings: {
          ...DEFAULT_BACKUP_SETTINGS,
          ...(prev.backupSettings ?? {}),
          ...updates,
          retentionDays: 5,
        },
      }));
    },
    [updateDb],
  );

  const handleRestoreDatabase = useCallback((restored: DatabaseState) => {
    const normalized = normalizeState({
      ...restored,
      profile: {
        ...restored.profile,
        onboardingStep: 'COMPLETE',
        updatedAt: new Date().toISOString(),
      },
    });
    persistDatabase(normalized);
    setDb(normalized);
    setSelectedGoldsmithId(null);
  }, []);

  const handleLoadSampleRecordsIntoExistingProfile = () => {
    updateDb((prev) => {
      const seeded = createDemoSeedState(prev.profile);
      return {
        ...seeded,
        masterItems: prev.masterItems.length > 0 ? prev.masterItems : seeded.masterItems,
        masterCaratages:
          prev.masterCaratages.length > 0 ? prev.masterCaratages : seeded.masterCaratages,
      };
    });
  };

  const handleResetApp = () => {
    const blank = resetToBlankDatabase();
    setDb(blank);
    lockSession();
    setRoute('DASHBOARD');
  };

  // GATE 1: First-Time Onboarding Flow (OTP -> Profile -> Initial Master Settings)
  if (db.profile.onboardingStep !== 'COMPLETE') {
    return (
      <OnboardingFlow
        profile={db.profile}
        masterItems={db.masterItems}
        masterCaratages={db.masterCaratages}
        onVerifiedOtp={handleVerifiedOtp}
        onSaveProfile={handleSaveInitialProfile}
        onAddMasterItem={handleAddMasterItem}
        onUpdateMasterItem={handleUpdateMasterItem}
        onDeleteMasterItem={handleDeleteMasterItem}
        onAddMasterCaratage={handleAddMasterCaratage}
        onUpdateMasterCaratage={handleUpdateMasterCaratage}
        onDeleteMasterCaratage={handleDeleteMasterCaratage}
        onCompleteOnboarding={handleCompleteOnboarding}
        onLoadDemoWorkshop={handleLoadDemoWorkshop}
      />
    );
  }

  // GATE 2: Returning User Authentication Screen (Biometric / PIN)
  if (!isUnlocked) {
    return <LockScreen profile={db.profile} onUnlock={unlockSession} />;
  }

  const currentNav =
    route === 'BACKUP'
      ? { id: 'BACKUP' as AppRoute, label: 'Backup & Restore', shortLabel: 'Backup', icon: Settings }
      : RAIL_DESTINATIONS.find((d) => d.id === route) || RAIL_DESTINATIONS[0];

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col md:flex-row">
      {/* TABLET & DESKTOP NAVIGATION RAIL / SIDEBAR (hidden on phones) */}
      <aside
        aria-label="Primary navigation"
        className="no-print hidden md:flex md:flex-col md:w-20 lg:w-60 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen"
      >
        <div className="h-16 px-4 lg:px-5 border-b border-slate-200 flex items-center justify-center lg:justify-start">
          <span className="font-display text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap hidden lg:inline">
            KaratLedger
          </span>
          <span className="font-display text-base font-bold text-slate-950 lg:hidden">KL</span>
        </div>

        <nav className="flex-1 p-2.5 lg:p-3 space-y-1 overflow-y-auto">
          {RAIL_DESTINATIONS.map((item) => {
            const Icon = item.icon;
            const active =
              route === item.id || (item.id === 'SETTINGS' && route === 'BACKUP');
            const badgeCount = item.id === 'KARIGAR_HUB' ? ownerPendingHubCount : 0;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                title={item.label}
                onClick={() => setRoute(item.id)}
                data-testid={`nav-${item.id.toLowerCase()}`}
                className={`relative w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center justify-center lg:justify-between gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="hidden lg:inline truncate">{item.label}</span>
                </span>
                {badgeCount > 0 && (
                  <span
                    data-testid="nav-karigar-hub-badge"
                    className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono-num font-bold flex items-center justify-center ${
                      active ? 'bg-amber-400 text-slate-950' : 'bg-red-600 text-white'
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 lg:p-3 border-t border-slate-200 space-y-2">
          <div className="hidden lg:block px-2.5 py-1">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {db.profile.companyName}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 truncate">
              {db.profile.mobileNumber}
            </p>
          </div>
          <div className="hidden lg:block">
            <PWAInstallButton appName="KaratLedger" compact />
          </div>
          <button
            type="button"
            onClick={lockSession}
            title="Lock Vault"
            aria-label="Lock Vault"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center justify-center lg:justify-start gap-2.5 text-xs font-medium transition-colors"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">Lock Vault</span>
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT SHELL */}
      <div className="flex-1 flex flex-col min-w-0">
        <OfflineIndicator />
        {/* MOBILE COMPACT TOP BAR (52px height — combined with 60px bottom nav = 112px < 15% of 844px) */}
        <header className="no-print md:hidden sticky top-0 z-30 h-[52px] bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between gap-3">
          <span className="font-display text-base font-bold text-slate-950 truncate">
            {currentNav.label}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label="Open Karigar App Hub alerts"
              onClick={() => setRoute('KARIGAR_HUB')}
              className={`relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
                route === 'KARIGAR_HUB' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Bell className="w-5 h-5" />
              {ownerPendingHubCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-num font-bold flex items-center justify-center">
                  {ownerPendingHubCount}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-label="Open Company Profile"
              onClick={() => setRoute('PROFILE')}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
                route === 'PROFILE' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Building2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              aria-label="Open Master Settings"
              onClick={() => setRoute('SETTINGS')}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors ${
                route === 'SETTINGS' || route === 'BACKUP'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* SCROLLABLE WORKSPACE VIEWPORT */}
        <main className="no-print flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 md:pb-8">
          {route === 'DASHBOARD' && (
            <DashboardView
              db={db}
              onOpenGoldsmith={(goldsmithId, metalType) => {
                setActiveMetal(metalType);
                setSelectedGoldsmithId(goldsmithId);
                setRoute('GOLDSMITHS');
              }}
              onToggleKarigarWorkStatus={handleToggleKarigarWorkStatus}
              onPrint={setPrintRequest}
            />
          )}

          {route === 'GOLDSMITHS' && (
            <GoldsmithsView
              db={db}
              activeMetal={activeMetal}
              selectedGoldsmithId={selectedGoldsmithId}
              dispatches={hub.dispatches}
              onChangeMetal={setActiveMetal}
              onSaveGoldsmith={handleSaveGoldsmith}
              onDeleteGoldsmith={handleDeleteGoldsmith}
              onAddTransaction={handleAddGoldsmithTx}
              onToggleWorkStatus={handleToggleKarigarWorkStatus}
              onDeleteTransaction={handleDeleteGoldsmithTx}
              onOpenKarigarInvite={(gs, forceNew) => void handleOpenKarigarInvite(gs, forceNew, false)}
              onPrint={setPrintRequest}
            />
          )}

          {route === 'KARIGAR_HUB' && (
            <OwnerKarigarHubView
              db={db}
              hub={hub}
              cloudUser={cloudUser}
              onConnectCloudSync={handleConnectCloudSync}
              onDisconnectCloudSync={handleDisconnectCloudSync}
              onOpenKarigarInvite={(gs, forceNew) => handleOpenKarigarInvite(gs, forceNew, false)}
              onAcceptReturnIntoLedger={(creditTx) => {
                updateDb((prev) => ({
                  ...prev,
                  goldsmithTransactions: [...prev.goldsmithTransactions, creditTx],
                }));
              }}
              onApproveDemandIntoLedger={(debitTx) => {
                updateDb((prev) => ({
                  ...prev,
                  goldsmithTransactions: [...prev.goldsmithTransactions, debitTx],
                }));
              }}
              onAdjustDispatchTxWeight={handleAdjustDispatchTxWeight}
            />
          )}

          {route === 'DIE_CUTTING' && (
            <DieCuttingView
              db={db}
              activeMetal={activeMetal}
              onChangeMetal={setActiveMetal}
              onAddDieCutter={handleAddDieCutter}
              onAddDieCuttingRecord={handleAddDieCuttingRecord}
              onCompleteDieCuttingRecord={handleCompleteDieCuttingRecord}
              onDeleteDieCuttingRecord={handleDeleteDieCuttingRecord}
              onPrint={setPrintRequest}
            />
          )}

          {route === 'MACHINING' && (
            <MachiningEnamelView
              db={db}
              activeMetal={activeMetal}
              onChangeMetal={setActiveMetal}
              onAddMachiningShop={handleAddMachiningShop}
              onAddMachiningRecord={handleAddMachiningRecord}
              onCompleteMachiningRecord={handleCompleteMachiningRecord}
              onDeleteMachiningRecord={handleDeleteMachiningRecord}
              onPrint={setPrintRequest}
            />
          )}

          {(route === 'PROFILE' || route === 'SETTINGS' || route === 'BACKUP') && (
            <ProfileSettingsView
              mode={route}
              db={db}
              onSwitchTab={(tab) => setRoute(tab)}
              onUpdateProfile={handleUpdateProfile}
              onUpdateBackupSettings={handleUpdateBackupSettings}
              onRestoreDatabase={handleRestoreDatabase}
              onLockApp={lockSession}
              onAddMasterItem={handleAddMasterItem}
              onUpdateMasterItem={handleUpdateMasterItem}
              onDeleteMasterItem={handleDeleteMasterItem}
              onAddMasterCaratage={handleAddMasterCaratage}
              onUpdateMasterCaratage={handleUpdateMasterCaratage}
              onDeleteMasterCaratage={handleDeleteMasterCaratage}
              onLoadDemoRecords={handleLoadSampleRecordsIntoExistingProfile}
              onResetApp={handleResetApp}
            />
          )}
        </main>
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR (60px height, 4 ergonomic thumb destinations) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-4 h-[60px]">
          {MOBILE_BOTTOM_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = route === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setRoute(tab.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  active ? 'text-[#8A5D0F] font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] leading-tight whitespace-nowrap">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* KARIGAR INVITE (SMS + WHATSAPP + OWNER OTP) MODAL */}
      {inviteModalState && (
        <KarigarInviteModal
          account={inviteModalState.account}
          otp={inviteModalState.otp}
          companyName={db.profile.companyName || 'KaratLedger Workshop'}
          isNewKarigar={inviteModalState.isNew}
          onRegenerateOtp={async () => {
            const gs = db.goldsmiths.find((g) => g.id === inviteModalState.account.karigarId);
            if (!gs) return;
            const { account, otp } = await upsertKarigarAndIssueOtp(gs, db, true);
            setHub(loadLocalHubState());
            setInviteModalState({ account, otp, isNew: inviteModalState.isNew });
          }}
          onClose={() => setInviteModalState(null)}
        />
      )}

      {/* PRINT & PDF EXPORT ENGINE MODAL */}
      {printRequest && (
        <PrintModal
          db={db}
          request={printRequest}
          onClose={() => setPrintRequest(null)}
        />
      )}
    </div>
  );
}
