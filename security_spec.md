# Security Specification — Ndei Mobile Accessories POS & Repair

## 1. Data Invariants
1. **Role & Identity Integrity**: Only the bootstrapped owner (`ndurumwangi254@gmail.com` with `email_verified == true`) or emails explicitly pre-registered in `/staff_directory/{email}` by the owner can obtain `owner`, `attendant`, or `technician` privileges. Users cannot self-assign or escalate their role in `/users/{uid}` or `/staff_roster/{uid}`.
2. **PII Isolation**: User email addresses in `/users/{uid}` and `/staff_directory/{email}` are strictly readable only by the profile owner (`request.auth.uid == uid`) or the shop Owner (`isOwner()`). Customer phone numbers in `/sales` and `/repairs` are restricted to authorized staff (`isOwner()`, `isAttendant()`, or the assigned `isTechnician()`). Public `/public_catalog` and `/locations` documents never expose supplier `costPrice`, customer PII, or staff emails.
3. **Stock & Ledger Atomicity**: Inventory quantities in `/inventory/{inventoryId}` can never become negative (`quantity >= 0`). Every stock deduction, addition, or cancellation restock is accompanied by an immutable `/stock_movements/{movementId}` ledger entry bound to `request.auth.uid` and `request.time`.
4. **Terminal Order Locking & Audit Preservation**: POS sales in `/sales/{saleId}` can never be deleted. Once `orderStatus == 'cancelled'`, the sale document is permanently locked against further updates. Unpaid credit sales can only transition from `paymentStatus: 'unpaid'` to `'paid'` while `orderStatus == 'completed'`.
5. **Path & Size Hardening**: Every document ID path variable is validated with `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`). Every string field has strict `.size()` bounds, arrays are bounded (`items.size() <= 50`, `partsUsed.size() <= 20`), and all timestamps enforce `request.time`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Self-Role Escalation**: Authenticated non-staff user creates `/users/{uid}` with `role: "owner"` -> `PERMISSION_DENIED` (not bootstrapped owner and not in `staff_directory`).
2. **Role Tampering on Update**: Attendant updates `/users/{uid}` changing `role` from `"attendant"` to `"owner"` -> `PERMISSION_DENIED` (`affectedKeys` & immutable `role` gate).
3. **Unverified Email Spoofing**: Token with `email: "ndurumwangi254@gmail.com"` and `email_verified: false` attempts owner action -> `PERMISSION_DENIED` (`email_verified == true` check).
4. **Shadow Field Injection**: Attendant creates a sale in `/sales/{saleId}` including an extra ghost field `adminApproved: true` -> `PERMISSION_DENIED` (`keys().hasOnly(...)` strict schema check).
5. **Cancelled Sale Resurrection**: Attendant attempts to update a sale where `existing().orderStatus == 'cancelled'` back to `'completed'` -> `PERMISSION_DENIED` (terminal state lock).
6. **Sale Deletion Attempt**: Attendant or Owner attempts `delete` on `/sales/{saleId}` to erase a wrong sale -> `PERMISSION_DENIED` (`allow delete: if false`).
7. **Negative Stock Poisoning**: Attendant updates `/inventory/{id}` with `quantity: -5` -> `PERMISSION_DENIED` (`quantity >= 0`).
8. **Product Cost Tampering**: Attendant attempts to update `/products/{productId}` `costPrice` -> `PERMISSION_DENIED` (only `isOwner()` can write `/products`).
9. **Spoofed Attribution**: Attendant creates `/sales/{saleId}` with `attendantUid: "other_uid"` -> `PERMISSION_DENIED` (`attendantUid == request.auth.uid`).
10. **Technician Cross-Read / Hijack**: Technician A attempts to read or update a repair ticket assigned to Technician B -> `PERMISSION_DENIED` (`resource.data.assignedTechnicianUid == request.auth.uid`).
11. **Oversized Array / String DoS**: Attendant submits `/sales/{saleId}` with 100 items or a 10KB `cancelReason` -> `PERMISSION_DENIED` (`items.size() <= 50`, `cancelReason.size() <= 240`).
12. **Client Timestamp Forgery**: Client submits `/sales/{saleId}` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED` (`createdAt == request.time`).
