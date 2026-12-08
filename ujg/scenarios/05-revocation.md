# 05 · Revocation (exploratory)

**Cast:** Alice (owner), Kim (recipient) · `ROLES=alice,kim devbox run ujg`
**Starting state:** the **end of scenario 02**. Don't reset in between: Kim must currently see Alice's shared project.
**E2E reference:** `test/authorization-revocation.test.ts`. The UI screen is `views/Authorizations.vue` (_Revoke_ → _Revoke access?_ → _Revoke_).

How the UI behaves here isn't covered by an e2e test, so write down what you observe.

## Part A: revoke Kim

1. **Kim:** leave Alice's shared project open in Vuejectron.
2. **Alice · Authorization UI → Peers:** on Kim's card, open **Authorizations** (`/authorizations?grantee=https://kim.id.docker`).
3. **Alice:** tick the authorization(s) created by the share. Ticking a parent selects its inherited children. Click **Revoke**, then confirm **Revoke** in the dialog.
4. **Kim:** wait 30–60 s and watch the app.
   - Does the project disappear live?
   - Does it disappear only after a reload?
   - Does it stay visible until something fails?
5. **Kim:** reload, then open the project again.

## Part B: revoke the application

1. **Alice · Authorization UI → Apps:** on Vuejectron's card, open **Authorizations** (grantee `https://vuejectron.docker/id`).
2. Revoke Vuejectron's authorization(s), then confirm.
3. **Alice · Vuejectron:** try to open her own projects. Then click **Login** again: does it ask for the needs again, like Dan in scenario 01?

## What to watch

- **Panel → HTTP lane:** Kim's data reads to `alice-*.data.docker`, and whether the status changes from 200 to 401/403 after the revoke. Also look for RPC `Failure` rows.
- **Panel → activity:** `AuthorizationRevoked` in Alice's lane. Does anything arrive in Kim's lane?
- **The question to answer:** there are three different relationships here:
  1. Alice authorizing an app on her own data;
  2. Alice authorizing Kim;
  3. Kim's app acting on data shared with Kim.

  Which grants disappear in each case, and who finds out?

## Record

- Write your findings at the bottom of this file.
- Use **Reset world** in the panel when you are done.
