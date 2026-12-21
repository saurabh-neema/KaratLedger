# KaratLedger & KarigarApp Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Workshop Ownership**: A workshop `/workshops/{ownerUid}` can only be read or modified by its verified owner (`request.auth.uid == ownerUid && request.auth.token.email_verified == true`) or bootstrapped admin (`Saurabh.Neema@gmail.com`).
2. **Owner-Controlled Karigar Identity**: A karigar document `/workshops/{ownerUid}/karigars/{karigarId}` stores PII (`mobileNumber`, `address`, `whatsappNumber`, `emailId`, `photoDataUrl`). Only the owner or the single bound karigar (`karigarUid == request.auth.uid`) may read it.
3. **Immutable Phone & Owner-Supplied Photo**: A bound karigar may update ONLY `['address', 'whatsappNumber', 'emailId', 'updatedAt']`. They can NEVER modify `mobileNumber`, `photoDataUrl`, `name`, `ownerUid`, or `karigarUid`.
4. **Non-Enumerable OTP Invites**: `/otpInvites/{inviteId}` strictly forbids `list` (`allow list: if false`). Claiming a karigar profile requires an unconsumed invite (`consumed == false`) matching both `ownerUid` and `karigarId` and atomically marks the invite consumed (`getAfter(...).data.consumed == true`).
5. **Dispatch State Machine & Terminal Locking**: Only the owner may create dispatches. Only the bound karigar may transition `PENDING_ACCEPTANCE` to `ACCEPTED`, `REJECTED`, or `WEIGHT_DIFF_REQUESTED`. Terminal states (`ACCEPTED`, `REJECTED`, `WEIGHT_ADJUSTED`) are locked against karigar modification.
6. **Return Verification & Wastage Adjustment**: Only the bound karigar (or owner) may create a return in `PENDING_OWNER_VERIFICATION`. Only the owner may adjust `ownerVerifiedWeight` / `ownerVerifiedWastage` and transition to `VERIFIED_ACCEPTED` or `REJECTED`. Terminal states are locked against karigar writes.
7. **Demand Workflow**: Only the bound karigar may raise a demand in `PENDING`. Only the owner may approve or reject it.
8. **Secure List Queries**: Every `allow list` rule evaluates `resource.data` directly without `get()`/`exists()` calls to guarantee O(1) authorization and zero scraping.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Karigar Update**: Karigar attempts to update `address` while injecting `isVerified: true`.
2. **Phone Number Tampering by Karigar**: Bound karigar attempts to change `mobileNumber` on their own profile.
3. **Owner Photo Overwrite by Karigar**: Bound karigar attempts to change `photoDataUrl` on their own profile.
4. **Cross-Karigar PII Read**: Karigar B attempts `get` on Karigar A's profile document.
5. **OTP Invite Collection Enumeration**: Authenticated user attempts `list` on `/otpInvites`.
6. **Unverified Email Admin Spoof**: Attacker signs in with `email == 'Saurabh.Neema@gmail.com'` and `email_verified == false`.
7. **Owner Spoofing on Dispatch Create**: Karigar attempts to create a `MaterialDispatch` with `ownerUid: ownerUid`.
8. **State Shortcutting on Return Create**: Karigar attempts to create a `KarigarReturn` directly with `status: 'VERIFIED_ACCEPTED'`.
9. **Terminal State Re-opening**: Karigar attempts to update a `MaterialDispatch` whose `status` is already `'ACCEPTED'`.
10. **ID Poisoning**: Attacker attempts to create a document with a 200-character or special-character ID (`../../admin`).
11. **Timestamp Forgery**: Client attempts to create a `MaterialDemand` with a client-forged `createdAt` not equal to `request.time`.
12. **Blanket List Scraping**: Karigar attempts to `list` `/workshops/{ownerUid}/dispatches` without filtering by their own `karigarUid == request.auth.uid`.
