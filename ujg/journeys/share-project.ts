import {
  FIRST_LOAD_TIMEOUT,
  WORKFLOW_TIMEOUT,
  enabled,
  signInVuejectron,
  texts,
  visible,
} from '../app/lib/journey.ts'
import type { Journey, JourneyContext } from '../app/lib/journey.ts'

async function run(ctx: JourneyContext): Promise<void> {
  const alice = ctx.session('alice').app
  const kim = ctx.session('kim').app
  const appOrigin = new URL(ctx.appOrigin).origin

  await ctx.step('Sign Alice and Kim in to Vuejectron')
  await signInVuejectron(ctx, 'alice')
  await signInVuejectron(ctx, 'kim')

  await ctx.step('Alice opens her data')
  const aliceLink = alice.getByRole('link', { name: 'Alice', exact: true })
  await visible(aliceLink)
  await aliceLink.click()
  await alice.waitForURL((url) => url.pathname.startsWith('/agent'), {
    timeout: FIRST_LOAD_TIMEOUT,
  })

  await ctx.step('Alice opens a project')
  const project = alice.locator('.v-list-item a[href*="project="]').first()
  await visible(project)
  const projectTitle = (await project.innerText()).trim()
  await project.click()
  try {
    await alice.waitForURL((url) => url.pathname.startsWith('/project'), {
      timeout: 10_000,
    })
  } catch {
    // The page transition can swallow the first click; the link is stable once
    // the agent view has settled.
    await ctx.step('Project link did not navigate; retrying after the transition')
    await project.click()
    await alice.waitForURL((url) => url.pathname.startsWith('/project'), {
      timeout: FIRST_LOAD_TIMEOUT,
    })
  }
  const aliceTaskCards = alice.locator('.v-card-title')
  await visible(aliceTaskCards.first())
  const taskTitles = (await aliceTaskCards.allInnerTexts()).map((title) => title.trim())
  await ctx.step(`Alice opens "${projectTitle}" with tasks: ${taskTitles.join(', ')}`)

  await ctx.step('Alice starts a share from the app bar')
  await alice.locator('.v-app-bar .mdi-share-variant').click()
  await alice.waitForURL((url) => url.pathname.startsWith('/authorize'), {
    timeout: FIRST_LOAD_TIMEOUT,
  })

  await ctx.step('Alice gives read access to the project and its inherited tasks')
  const shareCard = alice.locator('.v-card').filter({ hasText: 'Select peers' })
  await visible(shareCard)
  // the first selector is the project's; the child shape trees have their own
  await shareCard.locator('.mdi-eye-outline').first().click()
  const tasksRow = shareCard.locator('.v-list-item').filter({ hasText: 'Tasks' })
  await tasksRow.locator('.mdi-eye-outline').click()

  await ctx.step('Alice selects Kim as the peer')
  await shareCard.getByText('Kim', { exact: true }).click()

  await ctx.step('Alice shares')
  const share = shareCard.getByRole('button', { name: 'Share', exact: true })
  await enabled(share)
  await share.click()
  await alice.waitForURL((url) => url.origin === appOrigin, { timeout: WORKFLOW_TIMEOUT })

  await ctx.step('Kim receives the live update')
  const toast = kim.locator('.v-snackbar').filter({ hasText: 'Data from new peer' })
  await visible(toast, WORKFLOW_TIMEOUT)
  await toast.getByRole('button', { name: 'Show' }).click()
  await kim.waitForURL((url) => url.pathname.startsWith('/agent'), {
    timeout: FIRST_LOAD_TIMEOUT,
  })

  await ctx.step(`Kim opens "${projectTitle}" from the live update`)
  const sharedProject = kim.getByRole('link', { name: projectTitle })
  await visible(sharedProject)
  await sharedProject.click()
  await kim.waitForURL((url) => url.pathname.startsWith('/project'), {
    timeout: FIRST_LOAD_TIMEOUT,
  })
  await texts(kim.locator('.v-card-title'), taskTitles)
  await ctx.step(
    `Journey complete: Kim sees "${projectTitle}" and ${taskTitles.length} shared task(s)`
  )
}

export const shareProject: Journey = {
  id: 'share-project',
  title: 'Alice shares a project with Kim',
  description:
    'Alice opens a seeded project in Vuejectron, shares it read-only with Kim (tasks inherited), and Kim receives the grant live without reloading.',
  roles: ['alice', 'kim'],
  run,
}
