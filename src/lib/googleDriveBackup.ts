import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  BackupEnvelope,
  BackupIdentityMode,
  DriveBackupFile,
} from '../types/models';
import {
  buildBackupFileName,
  parseAndValidateBackupPayload,
  parseBackupDateFromFileName,
} from './backup';

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const DRIVE_FOLDER_NAME = 'KaratLedger Backups';
const DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files';

// Reuse existing Firebase app instance if already initialized
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// In-memory OAuth access token cache ONLY (never persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedUser: User | null = null;

export interface GoogleAuthSession {
  user: User;
  accessToken: string;
}

/**
 * Subscribes to Firebase Auth state changes and clears the in-memory token on sign-out.
 */
export function initGoogleDriveAuth(
  onAuthenticated: (session: GoogleAuthSession) => void,
  onUnauthenticated: () => void,
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      cachedUser = user;
      if (cachedAccessToken) {
        onAuthenticated({ user, accessToken: cachedAccessToken });
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onUnauthenticated();
      }
    } else {
      cachedUser = null;
      cachedAccessToken = null;
      onUnauthenticated();
    }
  });
}

/**
 * Initiates interactive Google Sign-In popup requesting least-privilege `drive.file` scope.
 * Optionally passes `login_hint` for the profile's Gmail address or registered mobile number.
 */
export async function signInWithGoogleForDrive(loginHint?: string): Promise<GoogleAuthSession> {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  const customParams: Record<string, string> = {
    prompt: 'select_account',
  };
  if (loginHint && loginHint.trim().length > 0) {
    customParams.login_hint = loginHint.trim();
  }
  provider.setCustomParameters(customParams);

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Drive access token was not granted. Please try signing in again.');
    }
    cachedAccessToken = credential.accessToken;
    cachedUser = result.user;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getCachedDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedGoogleUser(): User | null {
  return cachedUser;
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  cachedUser = null;
  await auth.signOut();
}

async function driveFetch(url: string, accessToken: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    // Token expired — clear in-memory cache so UI prompts fresh sign-in
    cachedAccessToken = null;
    throw new Error('Google Drive session expired. Please sign in with Google again.');
  }
  if (!res.ok) {
    let detail = '';
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      detail = errBody?.error?.message ?? '';
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail ? `Google Drive error: ${detail}` : `Google Drive request failed (${res.status}).`);
  }
  return res;
}

interface RawDriveFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  appProperties?: Record<string, string>;
}

/**
 * Finds or creates the dedicated "KaratLedger Backups" folder in the user's Google Drive.
 */
export async function findOrCreateBackupFolder(accessToken: string): Promise<string> {
  const query = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='karatledgerBackupFolder' and value='true' }`,
  );
  const listRes = await driveFetch(
    `${DRIVE_FILES_ENDPOINT}?q=${query}&fields=files(id,name)&spaces=drive&pageSize=5`,
    accessToken,
  );
  const listData = (await listRes.json()) as { files?: RawDriveFile[] };
  if (listData.files && listData.files.length > 0) {
    return listData.files[0].id;
  }

  // Create folder
  const createRes = await driveFetch(DRIVE_FILES_ENDPOINT, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: {
        karatledgerBackupFolder: 'true',
      },
    }),
  });
  const created = (await createRes.json()) as RawDriveFile;
  return created.id;
}

/**
 * Lists all KaratLedger JSON backup files stored in Google Drive (newest first).
 */
export async function listDriveBackups(accessToken: string): Promise<DriveBackupFile[]> {
  const folderId = await findOrCreateBackupFolder(accessToken);
  const query = encodeURIComponent(
    `'${folderId}' in parents and trashed=false and mimeType='application/json'`,
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,size,appProperties)');
  const res = await driveFetch(
    `${DRIVE_FILES_ENDPOINT}?q=${query}&fields=${fields}&orderBy=modifiedTime desc&pageSize=30`,
    accessToken,
  );
  const data = (await res.json()) as { files?: RawDriveFile[] };
  const files = data.files ?? [];

  return files
    .map((f): DriveBackupFile => {
      const props = f.appProperties ?? {};
      const parsedDate =
        props.backupDate ||
        parseBackupDateFromFileName(f.name) ||
        (f.modifiedTime ? f.modifiedTime.slice(0, 10) : new Date().toISOString().slice(0, 10));
      const identityMode: BackupIdentityMode = props.identityMode === 'MOBILE' ? 'MOBILE' : 'EMAIL';

      let summary: DriveBackupFile['summary'];
      if (props.transactionsCount !== undefined || props.dieCuttingCount !== undefined) {
        summary = {
          goldsmiths: Number(props.goldsmithsCount) || 0,
          transactions: Number(props.transactionsCount) || 0,
          dieCuttingRecords: Number(props.dieCuttingCount) || 0,
          machiningRecords: Number(props.machiningCount) || 0,
        };
      }

      return {
        id: f.id,
        name: f.name,
        backupDate: parsedDate,
        modifiedTime: f.modifiedTime ?? new Date().toISOString(),
        sizeBytes: Number(f.size) || 0,
        identityMode,
        profileEmail: props.profileEmail ?? '',
        registeredMobile: props.registeredMobile ?? '',
        companyName: props.companyName ?? '',
        summary,
      };
    })
    .sort((a, b) => {
      const dateCmp = b.backupDate.localeCompare(a.backupDate);
      if (dateCmp !== 0) return dateCmp;
      return b.modifiedTime.localeCompare(a.modifiedTime);
    });
}

/**
 * Uploads a new daily backup snapshot or updates an existing file (when `overwriteFileId`
 * is explicitly confirmed by the user).
 */
export async function uploadDriveBackup(
  accessToken: string,
  envelope: BackupEnvelope,
  overwriteFileId?: string,
): Promise<DriveBackupFile> {
  const folderId = await findOrCreateBackupFolder(accessToken);
  const fileName = buildBackupFileName(
    envelope.backupDate,
    envelope.identityMode,
    envelope.profileEmail,
    envelope.registeredMobile,
  );

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    appProperties: {
      karatledgerBackup: 'true',
      backupDate: envelope.backupDate,
      identityMode: envelope.identityMode,
      profileEmail: envelope.profileEmail.slice(0, 100),
      registeredMobile: envelope.registeredMobile.slice(0, 40),
      companyName: envelope.companyName.slice(0, 100),
      goldsmithsCount: String(envelope.summary.goldsmiths),
      transactionsCount: String(envelope.summary.transactions),
      dieCuttingCount: String(envelope.summary.dieCuttingRecords),
      machiningCount: String(envelope.summary.machiningRecords),
    },
  };

  if (!overwriteFileId) {
    metadata.parents = [folderId];
  }

  const boundary = `karatledger_boundary_${Date.now()}`;
  const jsonContent = JSON.stringify(envelope, null, 2);
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const url = overwriteFileId
    ? `${DRIVE_UPLOAD_ENDPOINT}/${encodeURIComponent(overwriteFileId)}?uploadType=multipart&fields=id,name,modifiedTime,size,appProperties`
    : `${DRIVE_UPLOAD_ENDPOINT}?uploadType=multipart&fields=id,name,modifiedTime,size,appProperties`;

  const res = await driveFetch(url, accessToken, {
    method: overwriteFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  const saved = (await res.json()) as RawDriveFile;
  return {
    id: saved.id,
    name: saved.name,
    backupDate: envelope.backupDate,
    modifiedTime: saved.modifiedTime ?? envelope.createdAt,
    sizeBytes: Number(saved.size) || jsonContent.length,
    identityMode: envelope.identityMode,
    profileEmail: envelope.profileEmail,
    registeredMobile: envelope.registeredMobile,
    companyName: envelope.companyName,
    summary: envelope.summary,
  };
}

/**
 * Downloads and strictly validates a KaratLedger backup file from Google Drive.
 */
export async function downloadDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<BackupEnvelope> {
  const res = await driveFetch(
    `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  );
  const rawText = await res.text();
  const parsed = parseAndValidateBackupPayload(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.envelope;
}

/**
 * Permanently deletes a Google Drive backup file (must only be called after explicit user confirmation).
 */
export async function deleteDriveBackupFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}`, accessToken, {
    method: 'DELETE',
  });
}
