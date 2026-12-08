# 01 · First-time authorization

**Cast:** Dan (first-time user) · `ROLES=dan devbox run ujg`
**Starting state:** fresh world (panel → **Reset world**). Dan owns two pods, `dan-east` (Hydra, Nimbus) and `dan-west` (Vega), each project with two tasks, and has **never** authorized Vuejectron.
**E2E reference:** `ui/authorization/e2e/vuejectron-share.spec.ts` ("dan authorizes vuejectron…")

## Steps

1. **Dan · Vuejectron tab:** click **Login**. You land on the Authorization UI at `/authorize`, which shows the app's _needs_ (Project, with Task inherited).
   - With `LOGIN=manual devbox run ujg` you go through `/login` first: `dan@yoyodyne.example` / `password`.
2. **Dan · /authorize:** open the top panel and switch its scope toggle to the per-agent option (`mdi-minus-box-outline`). The panel titled **Me** now shows a checked box, which means "all of my data" (`AllFromAgent`).
3. Click **Authorize**. The browser returns to Vuejectron _before_ the grants exist, and the app shows a waiting state while it polls.
4. Vuejectron routes to `/agent?agent=…` and lists **Hydra, Nimbus, Vega**. Open **Nimbus**: its tasks are **D3, D5**.

## What to watch

- **Panel → Dan's lane:** the `AuthorizationGranted` activity going from pending to done, and a `RPC /.sai/api` call followed by the app's registration being re-read.
- **Timing:** the grant generation and registration projection run as workflows _after_ the redirect; watch the panel until the activity reaches `done`.
- **The question to answer:** one authorization covers projects in **both** pods. Where did the per-registration grants come from?

## Done when

Dan sees all three projects and the Nimbus tasks without re-logging in.
