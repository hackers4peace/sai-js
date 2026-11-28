import type {
  EmbeddedNeedBasedAccessRequest,
  NeedBasedAccessRequestReceivedId,
  NeedBasedAccessRequestSentId,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
import { proxyActivities } from '@temporalio/workflow'

import type * as accessRequestActivities from '../activities/access-request.js'
import type * as grantsActivities from '../activities/grants.js'

const { forwardNeedBasedAccessRequest, materializeNeedBasedAccessRequest } = proxyActivities<
  typeof accessRequestActivities
>({
  startToCloseTimeout: '1 minute',
})

const { detectGrantedRequests: detectAndRecordGrantedRequests } = proxyActivities<
  typeof accessRequestActivities
>({
  startToCloseTimeout: '1 minute',
})

const { markActivitiesDone } = proxyActivities<typeof grantsActivities>({
  startToCloseTimeout: '1 minute',
})

export async function processNeedBasedAccessRequest(
  requester: SocialAgentId,
  request: EmbeddedNeedBasedAccessRequest,
  activity: NeedBasedAccessRequestSentId
): Promise<void> {
  await forwardNeedBasedAccessRequest({ requester, request, activity })
  await markActivitiesDone({
    webId: { id: requester.id, type: requester.type },
    activities: [activity],
  })
}

export async function processNeedBasedAccessRequestReceived(
  dataOwner: SocialAgentId,
  request: EmbeddedNeedBasedAccessRequest,
  activity: NeedBasedAccessRequestReceivedId
): Promise<void> {
  await materializeNeedBasedAccessRequest({ dataOwner, request, activity })
  await markActivitiesDone({
    webId: { id: dataOwner.id, type: dataOwner.type },
    activities: [activity],
  })
}

export async function detectGrantedRequests(requester: SocialAgentId): Promise<void> {
  await detectAndRecordGrantedRequests({ requester })
}
