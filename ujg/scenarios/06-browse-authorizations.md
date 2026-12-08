# 06 · Browse Alice's authorizations (read-only)

**Cast:** Alice · `ROLES=alice devbox run ujg`
**Starting state:** any (a fresh world gives exactly the listing below)
**E2E reference:** `ui/authorization/e2e/authorizations.spec.ts` and `test/authorizations.test.ts`

## Steps

1. **Alice · Authorization UI → Peers:** on Bob's card, open **Authorizations** (`/authorizations?grantee=https://bob.id.docker`).
2. You see two rows:
   - an **All from registry** parent;
   - an **Inherited** child, shown nested with the `↳` icon.

   Each row has at least one access-mode chip.

3. Do the same for Kim, and for Vuejectron (**Apps** → Vuejectron → **Authorizations**).
4. Open Alice's WebID from the panel (**view WebID**) and follow the registry links it advertises.

## What to watch

- **The scopes:** _All from registry_ versus _Selected from registry_ versus _All from agent_ (scenario 01).
- **The difference** between an authorization (Alice's decision) and the grants derived from it. The grants are visible on `https://reg.docker/alice/…` only to agents that are allowed to read them.

Nothing changes here, so no reset is needed.
