# 04 · Dan invites Kim

**Cast:** Dan (inviter), Kim (invitee) · `ROLES=dan,kim devbox run ujg`
**Starting state:** fresh world (panel → **Reset world**). Dan and Kim have **no relationship**.
**E2E reference:** `ui/authorization/e2e/invitation.spec.ts` and `test/invitation.test.ts`

Both people work in the **Authorization UI tab**.

## Steps

1. **Dan · Peers (`/social-agents`):** click **+** (`#add`), then **Create invitation**. Set the label to `Kim` and add any note, then click **Create invitation**.
2. **Dan:** the invitation card for _Kim_ appears once the workflow finishes. Click **Copy link**.
3. **Kim · Peers:** click **+**, then **Accept invitation**. Paste the link into **Invitation link**, set the label to `Dan`, then click **Accept invitation**.
4. **Kim:** _Dan_ appears as a peer card with a **Data** link.
5. **Dan:** the _Kim_ invitation card turns into a peer card with a **Data** link.

The UJG grants clipboard permission on `ui.auth.docker`, so Copy link and paste work across both windows.

## What to watch

- **Panel:** the chain `createInvitation`, then `acceptInvitation`, then `establishReciprocal`, as activities in both lanes.
- **The question to answer:** after this, does either peer have access to the other's data? (Compare with scenario 03.)

## Done when

Each of them sees the other as a peer.
