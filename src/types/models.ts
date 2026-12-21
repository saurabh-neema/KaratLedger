export type MetalType = 'GOLD' | 'SILVER';

export type SecurityMode = 'PIN' | 'FINGERPRINT' | 'FACE';

export type OnboardingStep = 'OTP' | 'PROFILE' | 'SETTINGS' | 'COMPLETE';

export type TransactionType = 'DEBIT' | 'CREDIT';

export type WorkshopRecordStatus = 'PENDING' | 'COMPLETED';

export type KarigarWorkStatus = 'WIP' | 'FINISHED';

export type SummaryPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type AppRoute =
  | 'DASHBOARD'
  | 'GOLDSMITHS'
  | 'KARIGAR_HUB'
  | 'DIE_CUTTING'
  | 'MACHINING'
  | 'PROFILE'
  | 'SETTINGS'
  | 'BACKUP';

export type BackupIdentityMode = 'EMAIL' | 'MOBILE';

export interface BackupSettings {
  identityMode: BackupIdentityMode;
  retentionDays: 5;
  lastBackupAt: string | null;
  lastBackupDate: string | null;
  lastBackupAccount: string | null;
  lastBackupFileName: string | null;
}

export interface CompanyProfile {
  id: 'default';
  companyName: string;
  businessAddress: string;
  mobileNumber: string;
  emailAddress: string;
  securityMode: SecurityMode;
  pinCode: string; // Stored locally for offline PIN verification / fallback
  onboardingStep: OnboardingStep;
  createdAt: string;
  updatedAt: string;
}

export interface MasterItem {
  id: string;
  name: string;
  createdAt: string;
}

export interface MasterCaratage {
  id: string;
  name: string;
  metalType: MetalType;
  purityPercent: number;
  createdAt: string;
}

export interface Goldsmith {
  id: string;
  name: string;
  mobileNumber: string;
  address: string;
  photoDataUrl: string | null;
  whatsappNumber?: string;
  emailId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GoldsmithTransaction {
  transactionId: string; // GS-YYYYMMDD-HHMMSS
  goldsmithId: string;
  transactionType: TransactionType; // DEBIT = Issued to Goldsmith, CREDIT = Received from Goldsmith
  metalType: MetalType;
  itemName: string;
  ornamentName?: string; // Purpose / Ornament Name when DEBIT (Issued to Karigar) — tracked on Dashboard as WIP
  workStatus?: KarigarWorkStatus; // 'WIP' | 'FINISHED' for DEBIT entries issued for an ornament
  weight: number; // grams, 3 decimal precision
  wastageWeight: number; // Allowed wastage (karigar salary), maintained separately on CREDIT entries (0 for DEBIT)
  carat: string;
  notes: string;
  transactionDate: string; // YYYY-MM-DD
  createdAt: string;
}

export interface DieCutter {
  id: string;
  name: string;
  mobileNumber?: string;
  createdAt: string;
}

export interface DieCuttingRecord {
  transactionId: string; // DIE-YYYYMMDD-HHMMSS — generated once on Issue and preserved through Receive
  status: WorkshopRecordStatus; // 'PENDING' when issued, 'COMPLETED' once received
  issuedTransactionId?: string; // Legacy v5 migration field (merged into parent on normalize)
  dieCutterId?: string;
  vendorName: string; // Die Cutter's Name
  transactionType: TransactionType; // 'DEBIT' while pending, 'CREDIT' once completed (legacy compat)
  metalType: MetalType;
  itemName: string;
  weight: number; // grams, 3 decimal precision (Issued weight while pending, Received weight once completed)
  metalIssued: number; // grams, 3 decimal precision (preserved from Issue)
  metalReceived: number; // grams, 3 decimal precision (0 while pending, > 0 once completed)
  weightDifference: number; // metalIssued - metalReceived
  amountRupees: number; // Amount in Indian Rupees (₹) — recorded on Receive (0 while pending)
  notes: string; // Issue notes
  receiveNotes?: string; // Optional notes added on Receive
  recordDate: string; // Issued date (YYYY-MM-DD)
  createdAt: string; // Issued ISO date-time
  receivedDate?: string; // Auto-stamped YYYY-MM-DD when received
  receivedAt?: string; // Auto-stamped ISO date-time when received
}

export interface MachiningShop {
  id: string;
  name: string;
  createdAt: string;
}

export interface MachiningRecord {
  transactionId: string; // MCH-YYYYMMDD-HHMMSS — generated once on Issue and preserved through Receive
  status: WorkshopRecordStatus; // 'PENDING' when issued, 'COMPLETED' once received
  issuedTransactionId?: string; // Legacy v5 migration field (merged into parent on normalize)
  shopId?: string;
  shopName: string; // Machining Shop Name
  transactionType: TransactionType; // 'DEBIT' while pending, 'CREDIT' once completed (legacy compat)
  metalType: MetalType;
  itemName: string;
  carat: string;
  weightIssued: number; // grams, 3 decimal precision (preserved from Issue)
  enamelWeight: number; // grams, 3 decimal precision (0 while pending, >= 0 once completed)
  totalWeightReceived: number; // grams, 3 decimal precision (0 while pending, > 0 once completed)
  wastageWeight: number; // grams, 3 decimal precision (0 while pending, >= 0 once completed)
  dustWeight: number; // grams, 3 decimal precision (0 while pending, >= 0 once completed)
  notes: string; // Issue notes
  receiveNotes?: string; // Optional notes added on Receive
  recordDate: string; // Issued date (YYYY-MM-DD)
  createdAt: string; // Issued ISO date-time
  receivedDate?: string; // Auto-stamped YYYY-MM-DD when received
  receivedAt?: string; // Auto-stamped ISO date-time when received
}

export interface DatabaseState {
  schemaVersion: number;
  profile: CompanyProfile;
  backupSettings?: BackupSettings;
  masterItems: MasterItem[];
  masterCaratages: MasterCaratage[];
  goldsmiths: Goldsmith[];
  goldsmithTransactions: GoldsmithTransaction[];
  dieCutters: DieCutter[];
  dieCuttingRecords: DieCuttingRecord[];
  machiningShops: MachiningShop[];
  machiningRecords: MachiningRecord[];
}

export interface BackupSummaryCounts {
  goldsmiths: number;
  transactions: number;
  dieCuttingRecords: number;
  machiningRecords: number;
}

export interface BackupEnvelope {
  format: 'KARATLEDGER_BACKUP_V1';
  backupDate: string; // YYYY-MM-DD
  createdAt: string; // ISO timestamp
  identityMode: BackupIdentityMode;
  profileEmail: string;
  registeredMobile: string;
  companyName: string;
  summary: BackupSummaryCounts;
  data: DatabaseState;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  backupDate: string; // YYYY-MM-DD
  modifiedTime: string;
  sizeBytes: number;
  identityMode: BackupIdentityMode;
  profileEmail: string;
  registeredMobile: string;
  companyName: string;
  summary?: BackupSummaryCounts;
}

export type PrintReportRequest =
  | {
      kind: 'GOLDSMITH_STATEMENT';
      goldsmithId: string;
      metalType: MetalType;
      startDate: string;
      endDate: string;
    }
  | {
      kind: 'DIE_CUTTING_REPORT';
      metalType: MetalType;
      startDate: string;
      endDate: string;
    }
  | {
      kind: 'MACHINING_REPORT';
      metalType: MetalType;
      startDate: string;
      endDate: string;
      shopName?: string;
    }
  | {
      kind: 'WORK_SUMMARY';
      metalType: MetalType;
      period: SummaryPeriod;
      referenceDate: string;
    };
