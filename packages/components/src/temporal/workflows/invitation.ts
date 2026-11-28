import type { CreateInvitationPojo, InvitationCreatedId } from '@janeirodigital/interop-data-model'
import { proxyActivities } from '@temporalio/workflow'

import type * as grantsActivities from '../activities/grants.js'
import type * as invitationActivities from '../activities/invitation.js'

const { createSocialAgentInvitation } = proxyActivities<typeof invitationActivities>({
  startToCloseTimeout: '1 minute',
})

const { markActivitiesDone } = proxyActivities<typeof grantsActivities>({
  startToCloseTimeout: '1 minute',
})

const SOCIAL_AGENT_TYPE = 'http://www.w3.org/ns/solid/interop#SocialAgent'

export async function createInvitation(
  webId: string,
  invitation: CreateInvitationPojo,
  activity: InvitationCreatedId
): Promise<void> {
  await createSocialAgentInvitation(webId, invitation)
  await markActivitiesDone({
    webId: { id: webId, type: [SOCIAL_AGENT_TYPE] },
    activities: [activity],
  })
}
