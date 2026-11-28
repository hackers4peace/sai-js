import type {
  AdminAuthorizationGrantedId,
  AdminAuthorizationRevokedId,
  AgentId,
  EmbeddedAdminAuthorization,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
import { executeChild, proxyActivities } from '@temporalio/workflow'

import type * as adminActivities from '../activities/admin.js'
import type * as grantsActivities from '../activities/grants.js'

const {
  buildAdminGrants,
  storeAdminGrant,
  createAdminGrantAcr,
  replaceAdminGrantLink,
  findAdminGrants,
  deleteAdminGrants,
  recordAdminAuthorizationAtId,
  deleteAdminAuthorizationAtId,
  syncAdminAcr: syncAdminAcrActivity,
} = proxyActivities<typeof adminActivities>({
  startToCloseTimeout: '1 minute',
})

const SOCIAL_AGENT_TYPE = 'http://www.w3.org/ns/solid/interop#SocialAgent'

const { markActivitiesDone } = proxyActivities<Pick<typeof grantsActivities, 'markActivitiesDone'>>(
  {
    startToCloseTimeout: '1 minute',
  }
)

export interface AdminWorkflowInput {
  webId: SocialAgentId
  admin: AgentId
  activityId?: string
}

export async function createAdminGrants(payload: AdminWorkflowInput): Promise<void> {
  const { registrySetGrant, dataRegistryGrants } = await buildAdminGrants({
    webId: payload.webId,
    admin: payload.admin,
  })
  for (const grant of [registrySetGrant, ...dataRegistryGrants]) {
    await storeAdminGrant(grant)
    await createAdminGrantAcr({ grant })
  }
  await replaceAdminGrantLink({
    webId: payload.webId,
    admin: payload.admin,
    grantIds: [registrySetGrant.id],
  })
}

export async function revokeAdminGrants(payload: AdminWorkflowInput): Promise<void> {
  const grants = await findAdminGrants({ webId: payload.webId, admin: payload.admin })
  await deleteAdminGrants({ webId: payload.webId, grants })
  await replaceAdminGrantLink({ webId: payload.webId, admin: payload.admin, grantIds: [] })
}

export async function syncAdminAcr(payload: {
  webId: SocialAgentId
  activityId?: string
}): Promise<void> {
  await syncAdminAcrActivity({ webId: payload.webId })
}

export async function processAdminAuthorizationGranted(
  webId: SocialAgentId,
  authorization: EmbeddedAdminAuthorization,
  activity: AdminAuthorizationGrantedId
): Promise<void> {
  await recordAdminAuthorizationAtId({ webId, authorization })
  await executeChild(createAdminGrants, {
    args: [{ webId, admin: { id: authorization.grantee, type: [SOCIAL_AGENT_TYPE] } }],
  })
  await executeChild(syncAdminAcr, { args: [{ webId }] })
  await markActivitiesDone({ webId, activities: [activity] })
}

export async function processAdminAuthorizationRevoked(
  webId: SocialAgentId,
  authorization: EmbeddedAdminAuthorization,
  activity: AdminAuthorizationRevokedId
): Promise<void> {
  await deleteAdminAuthorizationAtId({ webId, authorization })
  await executeChild(revokeAdminGrants, {
    args: [{ webId, admin: { id: authorization.grantee, type: [SOCIAL_AGENT_TYPE] } }],
  })
  await executeChild(syncAdminAcr, { args: [{ webId }] })
  await markActivitiesDone({ webId, activities: [activity] })
}
