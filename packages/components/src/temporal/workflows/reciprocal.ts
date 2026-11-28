import type {
  AgentRegistrationAddedId,
  EmbeddedSocialAgentInvitation,
  InvitationAcceptedId,
  SocialAgentRegistrationData,
} from '@janeirodigital/interop-data-model'
import { proxyActivities } from '@temporalio/workflow'

import type * as grantsActivities from '../activities/grants.js'
import type * as activities from '../activities/reciprocal.js'

const { invitationAcceptance, reciprocalRegistration, reciprocalWebhook } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: '1 minute',
  retry: {
    initialInterval: '5s',
    backoffCoefficient: 2,
    maximumInterval: '60s',
    maximumAttempts: 10,
  },
})

const { syncReciprocalMirror: syncMirrorActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 minutes',
  retry: {
    initialInterval: '5s',
    backoffCoefficient: 2,
    maximumInterval: '60s',
    maximumAttempts: 5,
  },
})

const { markActivitiesDone } = proxyActivities<typeof grantsActivities>({
  startToCloseTimeout: '1 minute',
})

const SOCIAL_AGENT_TYPE = 'http://www.w3.org/ns/solid/interop#SocialAgent'

export async function establishReciprocal(
  webId: string,
  registration: SocialAgentRegistrationData,
  accountId: string,
  activity: AgentRegistrationAddedId
): Promise<void> {
  const result = await reciprocalRegistration(webId, registration, accountId)
  await reciprocalWebhook(result)
  const mirror = await syncMirrorActivity({
    webId: { id: webId, type: [SOCIAL_AGENT_TYPE] },
    peerId: { id: registration.registeredAgent, type: [SOCIAL_AGENT_TYPE] },
  })
  if (mirror.peerGone) {
    throw new Error(
      `peer ${registration.registeredAgent} deleted its registration during the invitation`
    )
  }
  await markActivitiesDone({
    webId: { id: webId, type: [SOCIAL_AGENT_TYPE] },
    activities: [activity],
  })
}

export async function acceptInvitation(
  webId: string,
  object: EmbeddedSocialAgentInvitation,
  accountId: string,
  activity: InvitationAcceptedId
): Promise<void> {
  const { registration } = await invitationAcceptance(webId, object)
  const webhook = await reciprocalRegistration(webId, registration, accountId)
  await reciprocalWebhook(webhook)
  const mirror = await syncMirrorActivity({
    webId: { id: webId, type: [SOCIAL_AGENT_TYPE] },
    peerId: { id: webhook.peerId, type: [SOCIAL_AGENT_TYPE] },
  })
  if (mirror.peerGone) {
    throw new Error(`peer ${webhook.peerId} deleted its registration during the invitation`)
  }
  await markActivitiesDone({
    webId: { id: webId, type: [SOCIAL_AGENT_TYPE] },
    activities: [activity],
  })
}

export async function syncReciprocalMirror(
  payload: activities.SyncReciprocalMirrorInput
): Promise<activities.SyncReciprocalMirrorResult> {
  return syncMirrorActivity(payload)
}
