import type { MetalType } from './models';

export type DispatchStatus =
  | 'PENDING_ACCEPTANCE'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'WEIGHT_DIFF_REQUESTED'
  | 'WEIGHT_ADJUSTED';

export type ReturnStatus =
  | 'PENDING_OWNER_VERIFICATION'
  | 'VERIFIED_ACCEPTED'
  | 'REJECTED';

export type DemandStatus = 'PENDING' | 'APPROVED_ISSUED' | 'REJECTED';

export type SyncNotificationKind =
  | 'MATERIAL_ISSUED'
  | 'DISPATCH_ACCEPTED'
  | 'DISPATCH_REJECTED'
  | 'WEIGHT_DIFF_REQUESTED'
  | 'WEIGHT_ADJUSTED'
  | 'RETURN_SUBMITTED'
  | 'RETURN_VERIFIED'
  | 'RETURN_REJECTED'
  | 'DEMAND_RAISED'
  | 'DEMAND_APPROVED'
  | 'DEMAND_REJECTED';

export interface KarigarAccountSync {
  karigarId: string;
  ownerUid: string;
  karigarUid: string; // Empty until bound to Firebase Auth UID in cloud mode
  claimedInviteId: string;
  name: string;
  mobileNumber: string; // Owner-controlled Login ID (read-only for karigar)
  address: string; // Editable by both owner and karigar
  photoDataUrl: string; // Owner-supplied photo (read-only for karigar)
  whatsappNumber: string; // Karigar notification WhatsApp number
  emailId: string; // Karigar notification & backup email
  otpActive: boolean;
  otpExpiresAt: string; // ISO timestamp
  activeOtp?: string; // Visible ONLY in owner local hub for sending SMS/WhatsApp invite
  companyName: string;
  ownerMobile: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialDispatchRecord {
  dispatchId: string;
  transactionId: string;
  ownerUid: string;
  karigarId: string;
  karigarUid: string;
  karigarName: string;
  metalType: MetalType;
  itemName: string;
  ornamentName: string;
  carat: string;
  issuedWeight: number; // grams, 3 decimals
  notes: string;
  transactionDate: string;
  status: DispatchStatus;
  karigarObservedWeight: number; // grams, 3 decimals (0 until weight diff reported)
  weightDifference: number; // issuedWeight - karigarObservedWeight
  karigarResponseNote: string;
  ownerResolutionNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface KarigarReturnRecord {
  returnId: string;
  ownerUid: string;
  karigarId: string;
  karigarUid: string;
  karigarName: string;
  metalType: MetalType;
  itemName: string;
  carat: string;
  karigarWeight: number; // grams, 3 decimals
  karigarWastage: number; // grams, 3 decimals (claimed by karigar)
  karigarNotes: string;
  status: ReturnStatus;
  ownerVerifiedWeight: number; // grams, 3 decimals (editable by owner before accept)
  ownerVerifiedWastage: number; // grams, 3 decimals (editable by owner before accept)
  ownerNotes: string;
  linkedTransactionId: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialDemandRecord {
  demandId: string;
  ownerUid: string;
  karigarId: string;
  karigarUid: string;
  karigarName: string;
  metalType: MetalType;
  itemName: string;
  ornamentName: string;
  carat: string;
  requestedWeight: number; // grams, 3 decimals
  notes: string;
  status: DemandStatus;
  ownerNote: string;
  linkedDispatchId: string;
  createdAt: string;
  updatedAt: string;
}

export interface SyncNotificationRecord {
  notifId: string;
  ownerUid: string;
  recipientUid: string;
  recipientRole: 'OWNER' | 'KARIGAR';
  karigarId: string;
  kind: SyncNotificationKind;
  title: string;
  body: string;
  refId: string;
  read: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KarigarCatalogOption {
  items: string[];
  goldCarats: string[];
  silverCarats: string[];
}

export interface KarigarHubState {
  version: 1;
  ownerUid: string;
  companyName: string;
  ownerMobile: string;
  ownerEmail: string;
  catalog: KarigarCatalogOption;
  karigars: KarigarAccountSync[];
  dispatches: MaterialDispatchRecord[];
  returns: KarigarReturnRecord[];
  demands: MaterialDemandRecord[];
  notifications: SyncNotificationRecord[];
  updatedAt: string;
}

export interface KarigarBackupEnvelope {
  format: 'KARATLEDGER_KARIGAR_BACKUP_V1';
  exportedAt: string;
  karigarName: string;
  mobileNumber: string;
  whatsappNumber: string;
  emailId: string;
  address: string;
  companyName: string;
  dispatches: MaterialDispatchRecord[];
  returns: KarigarReturnRecord[];
  demands: MaterialDemandRecord[];
}
