# 02 · Alice shares a project with Kim

**Cast:** Alice (owner), Kim (recipient) · `ROLES=alice,kim devbox run ujg`
**Starting state:** fresh world (panel → **Reset world**). Alice and Kim are reciprocal peers, and both have authorized Vuejectron. Kim has **no data from Alice** yet.
**E2E reference:** `ui/authorization/e2e/vuejectron-share.spec.ts` ("alice shares a project…") and `test/share.test.ts`
**Scripted version:** `JOURNEY=share-project devbox run ujg` runs these steps automatically and logs each one to the panel.

## Steps

1. **Both · Vuejectron tab:** click **Login**, then **Sign In** (consent only, since the app is already registered).
2. **Kim:** stay on the Vuejectron home screen. **Do not reload** from here on.
3. **Alice · Vuejectron:** click **Alice**, open a project and note its tasks.
4. **Alice:** click the **share** icon in the app bar (`mdi-share-variant`). The app redirects Alice to the Authorization UI.
5. **Alice · "Select peers" card:**
   - set the first eye icon to _read_ for the project;
   - set the eye icon on the **Tasks** row, so tasks are inherited;
   - select **Kim**;
   - click **Share**.

   Alice is sent back to Vuejectron.

6. **Kim:** a toast appears, _"Data from new peer … Alice"_. Click **Show**. Alice's project and the same task cards appear.

## What to watch

- **Panel:** Alice's share activity, then _Kim's_ lane reacting with no click from Kim. This is the chain: reciprocal mirror sync, then Kim's delegated-grants workflow, then the registration PATCH.
- **HTTP lane:** Kim's app re-reading its registration after the notification.
- **The question to answer:** whose registry was written to? Alice's grant, Kim's mirror, or Kim's application registration?

## Variant

Share with **Bob** instead (`ROLES=alice,bob`). Bob is also a reciprocal peer with Vuejectron registered.

## Done when

Kim sees Alice's project and its tasks **without reloading**. Keep this state for scenario 05.
