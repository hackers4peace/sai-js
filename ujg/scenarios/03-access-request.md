# 03 · Alice requests access to Bob's data

**Cast:** Alice (requester), Bob (data owner) · `ROLES=alice,bob devbox run ujg`
**Starting state:** fresh world (panel → **Reset world**). Bob registers Alice as a peer but has granted her **nothing**.
**E2E reference:** `ui/authorization/e2e/access-request.spec.ts` and `test/access-request.test.ts`

Both people work in the **Authorization UI tab** (`ui.auth.docker`). Open both screens _before_ acting, then don't reload.

## Steps

1. **Bob · Peers (`/social-agents`):** find Alice's card. Its **Access** button is disabled, because there's no request yet.
2. **Alice · Peers → Bob → Data** (`/data-registries?agent=https://bob.id.docker`): Bob's list is empty and shows **Request access**.
3. **Alice:** click **Based on an application**, pick **Test client** (that's Vuejectron), then press Esc to close the picker.
4. **Alice:** the card changes to **Access requested** live.
5. **Bob:** Alice's **Access** button becomes enabled live. Click it to reach `/authorize`, which shows the requested needs (Project + Task).
6. **Bob:** click **Authorize**. Bob returns to Peers, and the badge clears.
7. **Alice:** Bob's data registry replaces _Access requested_, still without a reload.

## What to watch

- **Panel:** the activities for request sent and request received, then `AuthorizationGranted`, each landing in the right person's lane.
- **The question to answer:** compare this with scenario 02. The _recipient_ starts this flow, and the needs come from an application's declared needs, not from a selected resource.

## Done when

Alice sees Bob's data, and Bob's request badge is gone.
