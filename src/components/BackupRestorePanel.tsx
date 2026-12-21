import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  FileJson,
  HardDrive,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  BackupEnvelope,
  BackupIdentityMode,
  BackupSettings,
  DatabaseState,
  DriveBackupFile,
} from '../types/models';
import {
  BACKUP_RETENTION_DAYS,
  buildBackupFileName,
  createBackupEnvelope,
  formatBytes,
  parseAndValidateBackupPayload,
  planFiveDayRetention,
  resolveBackupLoginHint,
  type FiveDayRetentionPlan,
} from '../lib/backup';
import {
  deleteDriveBackupFile,
  downloadDriveBackup,
  getCachedDriveAccessToken,
  getCachedGoogleUser,
  initGoogleDriveAuth,
  listDriveBackups,
  signInWithGoogleForDrive,
  signOutGoogleDrive,
  uploadDriveBackup,
} from '../lib/googleDriveBackup';
import { DEFAULT_BACKUP_SETTINGS } from '../db/store';
import { getTodayIsoDate } from '../lib/precision';

interface BackupRestorePanelProps {
  db: DatabaseState;
  onUpdateBackupSettings: (updates: Partial<BackupSettings>) => void;
  onRestoreDatabase: (restored: DatabaseState) => void;
  onOpenProfileTab: () => void;
}

interface PendingRestoreState {
  sourceLabel: string;
  fileName: string;
  envelope: BackupEnvelope;
}

interface PendingSyncConfirmation {
  plan: FiveDayRetentionPlan;
  envelope: BackupEnvelope;
  fileName: string;
}

export function BackupRestorePanel({
  db,
  onUpdateBackupSettings,
  onRestoreDatabase,
  onOpenProfileTab,
}: BackupRestorePanelProps) {
  const settings: BackupSettings = db.backupSettings ?? DEFAULT_BACKUP_SETTINGS;
  const identityMode: BackupIdentityMode = settings.identityMode;

  const [googleUser, setGoogleUser] = useState<User | null>(() => getCachedGoogleUser());
  const [accessToken, setAccessToken] = useState<string | null>(() => getCachedDriveAccessToken());
  const [needsAuth, setNeedsAuth] = useState<boolean>(() => !getCachedDriveAccessToken());
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [driveBackups, setDriveBackups] = useState<DriveBackupFile[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isSyncingBackup, setIsSyncingBackup] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  // Explicit confirmation modals for mutating Drive actions and Restore actions
  const [pendingSyncConfirm, setPendingSyncConfirm] = useState<PendingSyncConfirmation | null>(
    null,
  );
  const [pendingDeleteFile, setPendingDeleteFile] = useState<DriveBackupFile | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestoreState | null>(null);

  const localFileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchBackups = useCallback(async (token: string) => {
    setIsLoadingList(true);
    try {
      const files = await listDriveBackups(token);
      setDriveBackups(files);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Google Drive backups.';
      setFeedback({ type: 'error', message: msg });
      if (msg.toLowerCase().includes('expired')) {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    } finally {
      setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      ({ user, accessToken: token }) => {
        setGoogleUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
      },
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (accessToken) {
      void fetchBackups(accessToken);
    }
  }, [accessToken, fetchBackups]);

  const activeIdentityValue =
    identityMode === 'EMAIL' ? db.profile.emailAddress : db.profile.mobileNumber;

  const loginHint = useMemo(
    () => resolveBackupLoginHint(identityMode, db.profile.emailAddress, db.profile.mobileNumber),
    [identityMode, db.profile.emailAddress, db.profile.mobileNumber],
  );

  const distinctDaysStored = useMemo(() => {
    const dates = new Set(driveBackups.map((f) => f.backupDate));
    return dates.size;
  }, [driveBackups]);

  const handleGoogleSignIn = async () => {
    setFeedback(null);
    setIsLoggingIn(true);
    try {
      const session = await signInWithGoogleForDrive(loginHint);
      setGoogleUser(session.user);
      setAccessToken(session.accessToken);
      setNeedsAuth(false);
      setFeedback({
        type: 'success',
        message: `Connected Google Drive as ${session.user.email || 'Google account'}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleDrive();
    setGoogleUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setDriveBackups([]);
    setFeedback({ type: 'success', message: 'Disconnected Google Drive session.' });
  };

  const executeDriveSync = async (
    token: string,
    envelope: BackupEnvelope,
    plan: FiveDayRetentionPlan,
  ) => {
    setIsSyncingBackup(true);
    setFeedback(null);
    try {
      const uploaded = await uploadDriveBackup(
        token,
        envelope,
        plan.existingTargetDateFile?.id,
      );

      // Delete any user-confirmed duplicate or expired backups beyond the 5-day window
      for (const oldFile of plan.filesToDelete) {
        await deleteDriveBackupFile(token, oldFile.id);
      }

      onUpdateBackupSettings({
        identityMode,
        retentionDays: 5,
        lastBackupAt: envelope.createdAt,
        lastBackupDate: envelope.backupDate,
        lastBackupAccount: googleUser?.email || activeIdentityValue,
        lastBackupFileName: uploaded.name,
      });

      await fetchBackups(token);

      const prunedNote =
        plan.filesToDelete.length > 0
          ? ` Removed ${plan.filesToDelete.length} older backup file(s) to maintain the 5-day retention window.`
          : '';
      setFeedback({
        type: 'success',
        message: `Backup for ${envelope.backupDate} saved to Google Drive (${uploaded.name}).${prunedNote}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to back up data to Google Drive.';
      setFeedback({ type: 'error', message: msg });
      if (msg.toLowerCase().includes('expired')) {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    } finally {
      setIsSyncingBackup(false);
    }
  };

  const handleInitiateDriveBackup = async () => {
    if (!accessToken) {
      setNeedsAuth(true);
      return;
    }

    setFeedback(null);
    const today = getTodayIsoDate();
    const envelope = createBackupEnvelope(db, today, identityMode);
    const fileName = buildBackupFileName(
      today,
      identityMode,
      envelope.profileEmail,
      envelope.registeredMobile,
    );

    // Refresh Drive listing right before planning so retention is always accurate
    setIsLoadingList(true);
    let currentFiles = driveBackups;
    try {
      currentFiles = await listDriveBackups(accessToken);
      setDriveBackups(currentFiles);
    } catch (err) {
      setIsLoadingList(false);
      const msg = err instanceof Error ? err.message : 'Unable to check existing Drive backups.';
      setFeedback({ type: 'error', message: msg });
      return;
    }
    setIsLoadingList(false);

    const plan = planFiveDayRetention(currentFiles, today, BACKUP_RETENTION_DAYS);

    if (plan.requiresDestructiveConfirmation) {
      // Explicit user confirmation required before overwriting today's file or pruning > 5 days
      setPendingSyncConfirm({ plan, envelope, fileName });
      return;
    }

    await executeDriveSync(accessToken, envelope, plan);
  };

  const handleConfirmDriveSync = async () => {
    if (!pendingSyncConfirm || !accessToken) return;
    const { envelope, plan } = pendingSyncConfirm;
    setPendingSyncConfirm(null);
    await executeDriveSync(accessToken, envelope, plan);
  };

  const handlePreviewDriveRestore = async (file: DriveBackupFile) => {
    if (!accessToken) {
      setNeedsAuth(true);
      return;
    }
    setFeedback(null);
    setDownloadingId(file.id);
    try {
      const envelope = await downloadDriveBackup(accessToken, file.id);
      setPendingRestore({
        sourceLabel: 'Google Drive Backup',
        fileName: file.name,
        envelope,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to download backup from Google Drive.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!pendingDeleteFile || !accessToken) return;
    const target = pendingDeleteFile;
    setPendingDeleteFile(null);
    setDeletingId(target.id);
    setFeedback(null);
    try {
      await deleteDriveBackupFile(accessToken, target.id);
      await fetchBackups(accessToken);
      setFeedback({
        type: 'success',
        message: `Deleted Google Drive backup "${target.name}".`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete Google Drive backup.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownloadLocalBackup = () => {
    const today = getTodayIsoDate();
    const envelope = createBackupEnvelope(db, today, identityMode);
    const fileName = buildBackupFileName(
      today,
      identityMode,
      envelope.profileEmail,
      envelope.registeredMobile,
    );
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'success',
      message: `Downloaded local backup snapshot (${fileName}).`,
    });
  };

  const handleLocalFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so re-selecting the same file works cleanly
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    try {
      const rawText = await file.text();
      const parsed = parseAndValidateBackupPayload(rawText);
      if (!parsed.ok) {
        setFeedback({ type: 'error', message: parsed.error });
        return;
      }
      setPendingRestore({
        sourceLabel: 'Local Backup File',
        fileName: file.name,
        envelope: parsed.envelope,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Could not read the selected backup file.',
      });
    }
  };

  const handleConfirmRestore = () => {
    if (!pendingRestore) return;
    const { envelope, sourceLabel } = pendingRestore;
    onRestoreDatabase(envelope.data);
    setPendingRestore(null);
    setFeedback({
      type: 'success',
      message: `Restored ${envelope.summary.goldsmiths} karigars, ${envelope.summary.transactions} ledger entries, and ${envelope.summary.dieCuttingRecords} die cutting records from ${sourceLabel} (${envelope.backupDate}).`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="backup-feedback-banner"
          className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-700" />
            )}
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setFeedback(null)}
            className="text-slate-500 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Google Drive 5-Day Rolling Cloud Backup */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5 text-[#8A5D0F]" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-950">
                  Google Drive 5-Day Rolling Backup
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Stores up to 5 daily snapshots inside your <span className="font-medium text-slate-700">KaratLedger Backups</span> Drive folder with strict Gold &amp; Silver ledger integrity.
                </p>
              </div>
            </div>

            <div
              data-testid="retention-badge"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono-num font-semibold text-slate-800 whitespace-nowrap self-start"
            >
              <CalendarDays className="w-3.5 h-3.5 text-slate-600" />
              {accessToken ? `${Math.min(distinctDaysStored, 5)} / 5 Days` : '5-Day Policy'}
            </div>
          </div>

          {/* Step 1: Backup Account Binding (Profile Gmail vs Registered Mobile Number) */}
          <fieldset className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <legend className="text-xs font-semibold text-slate-800">
                Backup Account Identity
              </legend>
              <button
                type="button"
                onClick={onOpenProfileTab}
                className="text-xs font-medium text-[#8A5D0F] hover:underline"
              >
                Edit Profile Email / Mobile
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="identity-mode-email"
                aria-pressed={identityMode === 'EMAIL'}
                onClick={() => onUpdateBackupSettings({ identityMode: 'EMAIL' })}
                className={`text-left p-3.5 rounded-xl border transition-colors min-h-[68px] ${
                  identityMode === 'EMAIL'
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>Profile Gmail Address</span>
                </div>
                <p
                  className={`mt-1 text-xs truncate font-mono-num ${
                    identityMode === 'EMAIL' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {db.profile.emailAddress || 'Not set in profile'}
                </p>
              </button>

              <button
                type="button"
                data-testid="identity-mode-mobile"
                aria-pressed={identityMode === 'MOBILE'}
                onClick={() => onUpdateBackupSettings({ identityMode: 'MOBILE' })}
                className={`text-left p-3.5 rounded-xl border transition-colors min-h-[68px] ${
                  identityMode === 'MOBILE'
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Smartphone className="w-4 h-4 shrink-0" />
                  <span>Registered Mobile Number</span>
                </div>
                <p
                  className={`mt-1 text-xs truncate font-mono-num ${
                    identityMode === 'MOBILE' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {db.profile.mobileNumber || 'Not set in profile'}
                </p>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Google Sign-In will pre-fill <span className="font-mono-num font-medium text-slate-700">{activeIdentityValue || 'your account'}</span> so backups are saved directly to your chosen Google account&apos;s Drive.
            </p>
          </fieldset>

          {/* Step 2: Google Drive Authentication & Sync Controls */}
          {needsAuth || !accessToken ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5 space-y-3.5">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">
                  Connect Google Drive to enable 5-day cloud backups
                </p>
                <p className="text-xs text-slate-600">
                  Sign in using your Google account linked to{' '}
                  <span className="font-mono-num font-semibold text-slate-800">
                    {activeIdentityValue || 'your profile'}
                  </span>
                  . KaratLedger only accesses backup files it creates in your Drive.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={isLoggingIn}
                  data-testid="google-signin-button"
                  className="gsi-material-button"
                >
                  <div className="gsi-material-button-state" />
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      {isLoggingIn ? 'Connecting...' : 'Sign in with Google'}
                    </span>
                    <span style={{ display: 'none' }}>Sign in with Google</span>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Connected Account Bar */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-950 truncate">
                      Connected: {googleUser?.email || 'Google Drive Account'}
                    </p>
                    <p className="text-[11px] text-emerald-900/80">
                      {settings.lastBackupAt
                        ? `Last backup: ${new Date(settings.lastBackupAt).toLocaleString()}`
                        : 'Ready to save your first daily backup'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleGoogleSignOut}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-emerald-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Switch Account
                </button>
              </div>

              {/* Primary Sync & Refresh Buttons */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleInitiateDriveBackup}
                  disabled={isSyncingBackup || isLoadingList}
                  data-testid="drive-backup-now-btn"
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
                >
                  {isSyncingBackup ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CloudUpload className="w-4 h-4" />
                  )}
                  {isSyncingBackup ? 'Backing up to Drive...' : "Back Up Today's Data Now"}
                </button>

                <button
                  type="button"
                  onClick={() => accessToken && void fetchBackups(accessToken)}
                  disabled={isLoadingList}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoadingList ? 'animate-spin' : ''}`} />
                  Refresh Backups
                </button>
              </div>

              {/* Stored Google Drive Backups Table/List */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Google Drive Backup History (Last 5 Days)
                  </span>
                  <span className="text-[11px] font-mono-num text-slate-500">
                    {driveBackups.length} file{driveBackups.length === 1 ? '' : 's'}
                  </span>
                </div>

                {isLoadingList ? (
                  <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading backups from Google Drive...
                  </div>
                ) : driveBackups.length === 0 ? (
                  <div className="p-8 text-center space-y-1">
                    <p className="text-sm font-medium text-slate-700">No cloud backups yet</p>
                    <p className="text-xs text-slate-500">
                      Click &ldquo;Back Up Today&apos;s Data Now&rdquo; to create Day 1 of your 5-day rolling backup history.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {driveBackups.map((file) => (
                      <li
                        key={file.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/60"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num text-sm font-bold text-slate-950">
                              {file.backupDate}
                            </span>
                            <span className="text-[11px] font-mono-num text-slate-500">
                              · {formatBytes(file.sizeBytes)}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              · {file.identityMode === 'MOBILE' ? 'Mobile' : 'Gmail'}:{' '}
                              <span className="font-mono-num text-slate-700">
                                {file.identityMode === 'MOBILE'
                                  ? file.registeredMobile || '—'
                                  : file.profileEmail || '—'}
                              </span>
                            </span>
                          </div>
                          <p className="text-[11px] font-mono-num text-slate-500 truncate">
                            {file.name}
                          </p>
                          {file.summary && (
                            <p className="text-[11px] text-slate-600 font-mono-num">
                              {file.summary.goldsmiths} karigars · {file.summary.transactions}{' '}
                              ledger entries · {file.summary.dieCuttingRecords} die cutting
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={downloadingId === file.id}
                            onClick={() => void handlePreviewDriveRestore(file)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60"
                          >
                            {downloadingId === file.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CloudDownload className="w-3.5 h-3.5" />
                            )}
                            Restore
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete backup ${file.backupDate}`}
                            disabled={deletingId === file.id}
                            onClick={() => setPendingDeleteFile(file)}
                            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200 hover:bg-red-50 disabled:opacity-60"
                          >
                            {deletingId === file.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* Last Sync Metadata Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-slate-500">Retention Window</p>
              <p className="mt-0.5 font-semibold text-slate-900">
                5 Most Recent Backup Days (1 Snapshot / Day)
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-slate-500">Last Cloud Backup</p>
              <p className="mt-0.5 font-mono-num font-semibold text-slate-900 truncate">
                {settings.lastBackupDate
                  ? `${settings.lastBackupDate} (${settings.lastBackupAccount || 'Drive'})`
                  : 'Not backed up yet'}
              </p>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Local Backup Snapshot & Full Data Restore */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
          <div className="flex items-start gap-3 border-b border-slate-200 pb-4">
            <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-slate-700" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-950">
                Offline Backup &amp; Restore
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Export a validated JSON snapshot to your device or restore a previously saved backup file.
              </p>
            </div>
          </div>

          {/* Current Local Workshop Record Counts */}
          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <dt className="text-slate-500">Karigars</dt>
              <dd
                data-testid="backup-count-goldsmiths"
                className="font-mono-num text-lg font-bold text-slate-950 mt-0.5"
              >
                {db.goldsmiths.length}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <dt className="text-slate-500">Ledger Transactions</dt>
              <dd
                data-testid="backup-count-transactions"
                className="font-mono-num text-lg font-bold text-slate-950 mt-0.5"
              >
                {db.goldsmithTransactions.length}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <dt className="text-slate-500">Die Cutting</dt>
              <dd
                data-testid="backup-count-die-cutting"
                className="font-mono-num text-lg font-bold text-slate-950 mt-0.5"
              >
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

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleDownloadLocalBackup}
              data-testid="download-local-backup-btn"
              className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 hover:bg-slate-50"
            >
              <Download className="w-4 h-4" />
              Download Local Backup (.json)
            </button>

            <input
              ref={localFileInputRef}
              type="file"
              accept=".json,application/json"
              data-testid="restore-local-file-input"
              onChange={(e) => void handleLocalFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => localFileInputRef.current?.click()}
              data-testid="restore-local-backup-btn"
              className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
            >
              <Upload className="w-4 h-4" />
              Restore from Backup File (.json)
            </button>
          </div>

          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <FileJson className="w-4 h-4 text-[#8A5D0F] shrink-0" />
              Verified Restore Safety
            </p>
            <p className="text-[11px] leading-relaxed text-amber-900/90">
              Every Google Drive or local JSON restore is validated for strict Gold/Silver segregation and 3-decimal weight integrity before replacing your device records. You can review record counts before confirming.
            </p>
          </div>
        </section>
      </div>

      {/* CONFIRMATION MODAL 1: Overwrite Today's Backup / Prune Backups Older Than 5 Days */}
      {pendingSyncConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sync-title"
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <h3 id="confirm-sync-title" className="text-base font-bold text-slate-950">
                    Confirm Google Drive Backup Update
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Review the files that will be updated or removed in your Google Drive to maintain the 5-day backup policy.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close confirmation"
                onClick={() => setPendingSyncConfirm(null)}
                className="text-slate-400 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {pendingSyncConfirm.plan.existingTargetDateFile && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                  <p className="font-semibold text-amber-950">
                    Overwrite today&apos;s existing backup ({pendingSyncConfirm.envelope.backupDate}):
                  </p>
                  <p className="font-mono-num text-amber-900 break-all">
                    {pendingSyncConfirm.plan.existingTargetDateFile.name}
                  </p>
                </div>
              )}

              {pendingSyncConfirm.plan.filesToDelete.length > 0 && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-1.5">
                  <p className="font-semibold text-red-900">
                    Permanently delete {pendingSyncConfirm.plan.filesToDelete.length} older/duplicate backup file(s) outside the 5-day window:
                  </p>
                  <ul className="space-y-1 font-mono-num text-red-800">
                    {pendingSyncConfirm.plan.filesToDelete.map((f) => (
                      <li key={f.id} className="truncate">
                        • {f.backupDate} — {f.name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setPendingSyncConfirm(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDriveSync()}
                className="min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                Confirm &amp; Sync Backup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL 2: Delete Individual Google Drive Backup */}
      {pendingDeleteFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-drive-title"
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-700 mt-0.5 shrink-0" />
              <div>
                <h3 id="confirm-delete-drive-title" className="text-base font-bold text-slate-950">
                  Delete Google Drive Backup?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  This will permanently delete the backup from your Google Drive. This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p className="font-semibold text-slate-900">Date: {pendingDeleteFile.backupDate}</p>
              <p className="font-mono-num text-slate-600 break-all">{pendingDeleteFile.name}</p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setPendingDeleteFile(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteDriveFile()}
                className="min-h-[42px] px-4 rounded-xl bg-red-700 text-white text-xs font-semibold hover:bg-red-800"
              >
                Delete Backup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL 3: Preview & Confirm Full Data Restore (Drive or Local File) */}
      {pendingRestore && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-restore-title"
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <RotateCcw className="w-5 h-5 text-[#8A5D0F] mt-0.5 shrink-0" />
                <div>
                  <h3 id="confirm-restore-title" className="text-base font-bold text-slate-950">
                    Restore Workshop Data?
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Restoring will replace all current records on this device with the snapshot below.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close restore preview"
                onClick={() => setPendingRestore(null)}
                className="text-slate-400 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Source</span>
                <span className="font-semibold text-slate-900">{pendingRestore.sourceLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Company</span>
                <span className="font-semibold text-slate-900 truncate">
                  {pendingRestore.envelope.companyName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Backup Date</span>
                <span className="font-mono-num font-semibold text-slate-900">
                  {pendingRestore.envelope.backupDate}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Profile Account</span>
                <span className="font-mono-num text-slate-800 truncate">
                  {pendingRestore.envelope.profileEmail} · {pendingRestore.envelope.registeredMobile}
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200 grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-[11px] text-slate-500">Karigars</p>
                  <p className="font-mono-num font-bold text-slate-950">
                    {pendingRestore.envelope.summary.goldsmiths}
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-[11px] text-slate-500">Ledger Entries</p>
                  <p className="font-mono-num font-bold text-slate-950">
                    {pendingRestore.envelope.summary.transactions}
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-[11px] text-slate-500">Die Cutting</p>
                  <p className="font-mono-num font-bold text-slate-950">
                    {pendingRestore.envelope.summary.dieCuttingRecords}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-restore-btn"
                onClick={handleConfirmRestore}
                className="min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                Confirm &amp; Restore Data
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
