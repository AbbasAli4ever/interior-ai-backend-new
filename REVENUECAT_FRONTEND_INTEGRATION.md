# RevenueCat Frontend Integration Guide

This guide explains how to integrate RevenueCat purchases on the frontend (iOS/Android/React Native/Flutter) so they connect correctly with this backend.

---

## How It Works (Overview)

```
User purchases in app
        │
        ▼
RevenueCat SDK (on device)
        │
        ▼
RevenueCat servers validate & process
        │
        ▼  (webhook)
POST /webhooks/revenuecat  ← This backend
        │
        ▼
DB updated: user.subscribed = true
           subscription.totalCredits = N
```

The backend is **purely webhook-driven**. You do not call any backend endpoint to "activate" a purchase — RevenueCat calls this backend automatically after a purchase succeeds.

---

## Step 1: Set the RevenueCat App User ID

**This is the most critical step.**

RevenueCat must know which backend user made the purchase. Set the App User ID in the RevenueCat SDK to the user's backend `id` (UUID) — the same `id` returned from the login/signup endpoints.

### React Native
```ts
import Purchases from 'react-native-purchases';

// After login/signup, set the user ID
await Purchases.logIn(user.id); // user.id = UUID from your backend
```

### Swift (iOS)
```swift
Purchases.shared.logIn(user.id) { (customerInfo, created, error) in
    // handle result
}
```

### Kotlin (Android)
```kotlin
Purchases.sharedInstance.logIn(user.id) { customerInfo, created, error ->
    // handle result
}
```

### Flutter
```dart
await Purchases.logIn(userId); // userId = UUID from your backend
```

> **Why:** The backend uses `event.app_user_id` from the webhook payload to look up the user and credit their account. If this ID doesn't match a user in the database, the subscription will not be applied.

---

## Step 2: Available Products

The following product IDs are configured in the backend. Use these exact identifiers when setting up offerings in the RevenueCat dashboard:

| Product ID | Credits Granted |
|---|---|
| `plan_499_usd_50_uses` | 50 credits |
| `plan_999_usd_120_uses` | 120 credits |

> These map to credits the user can spend on AI design generations.

---

## Step 3: Trigger a Purchase

Use the RevenueCat SDK to present offerings and handle purchases. The SDK handles the App Store / Play Store transaction entirely.

### React Native example
```ts
import Purchases, { PurchasesPackage } from 'react-native-purchases';

// Fetch available offerings
const offerings = await Purchases.getOfferings();
const pkg: PurchasesPackage = offerings.current.availablePackages[0];

// Purchase
try {
  const { customerInfo } = await Purchases.purchasePackage(pkg);
  // Purchase succeeded — backend will be notified automatically via webhook
  // Poll your backend or wait for push notification to refresh UI
} catch (e) {
  if (!e.userCancelled) {
    console.error('Purchase failed', e);
  }
}
```

You do **not** need to call any backend endpoint after a successful purchase. The webhook flow handles everything.

---

## Step 4: Check Subscription Status from the Backend

After a purchase completes (and the webhook has fired), query your backend to get the latest user/subscription state. Use these existing endpoints:

> These are JWT-authenticated — include the `Authorization: Bearer <access_token>` header.

### Check if user is subscribed
Look at the `subscribed` boolean field on the user profile response.

### Check remaining credits
Credits are tracked as `totalCredits - usedCredits` on the active `Subscription` record. Implement a "get me" endpoint or credits endpoint on the backend to expose this, or use the subscription data if already returned.

---

## Step 5: Handle Subscription Expiration

When a subscription expires, RevenueCat sends an `EXPIRATION` webhook. The backend automatically:

- Sets `user.subscribed = false`
- Marks active subscriptions as exhausted

Your frontend should handle this gracefully — if an API call returns a `403` or "subscription required" error, show the paywall again.

---

## Step 6: Restore Purchases

Always implement a "Restore Purchases" button (required by App Store guidelines).

### React Native
```ts
const customerInfo = await Purchases.restorePurchases();
// RevenueCat will re-fire webhooks for active entitlements if needed
// Or re-sync: await Purchases.syncPurchases();
```

---

## Step 7: RevenueCat Dashboard Configuration

In the [RevenueCat Dashboard](https://app.revenuecat.com):

1. **Webhook URL:** Set to `https://<your-api-domain>/webhooks/revenuecat`
2. **Authorization Header:** Set to `Bearer <REVENUECAT_WEBHOOK_SECRET>` — this must match the `REVENUECAT_WEBHOOK_SECRET` environment variable on the backend server.
3. **App User ID:** Ensure "Allow Sharing App User IDs" is disabled to prevent ID collisions.

---

## Environment Variable Required on Backend

| Variable | Description |
|---|---|
| `REVENUECAT_WEBHOOK_SECRET` | Shared secret used to authenticate incoming webhooks from RevenueCat |

---

## Sequence Diagram

```
Frontend              RevenueCat             Backend
   │                      │                     │
   │── logIn(userId) ────▶│                     │
   │                      │                     │
   │── purchasePackage() ─▶│                    │
   │                      │── POST /webhooks ──▶│
   │                      │   (INITIAL_PURCHASE)│
   │                      │                     │── update user.subscribed = true
   │                      │                     │── create Subscription record
   │                      │                     │   (totalCredits = 50 or 120)
   │                      │◀── 200 OK ──────────│
   │◀─ customerInfo ──────│                     │
   │                      │                     │
   │── GET /me ──────────────────────────────────▶
   │◀─ { subscribed: true, ... } ────────────────│
```

---

## Webhook Events Handled

| Event Type | Backend Action |
|---|---|
| `INITIAL_PURCHASE` | Creates subscription, grants credits, sets `subscribed = true` |
| `RENEWAL` | Creates new subscription record, grants credits, sets `subscribed = true` |
| `EXPIRATION` | Sets `subscribed = false`, exhausts active subscription credits |
| All others | Recorded for idempotency, no user state change |

---

## Notes

- **Idempotency:** The backend deduplicates webhook events by `event.id`. Duplicate deliveries from RevenueCat are safe and ignored.
- **Credits are per-subscription:** Each purchase creates a new `Subscription` row. Credits from multiple purchases do not currently merge — the most recent active subscription applies.
- **Free trials:** New users start with `freeTrialsLeft = 3` (tracked separately from paid subscriptions).
