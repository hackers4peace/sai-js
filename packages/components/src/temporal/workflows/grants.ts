import type {
  ActivityData,
  AdminAuthorizationGranted,
  AdminAuthorizationRevoked,
  AgentId,
  AuthorizationGranted,
  AuthorizationGrantedId,
  AuthorizationRevoked,
  DataAuthorizationData,
  DataAuthorizationRef,
  DelegatedGrantsUpdated,
  FinalDataAuthorizationData,
  FinalGrantData,
  GeneratedGrants,
  GrantData,
  GrantId,
  InvitationCreated,
  NeedBasedAccessRequestReceived,
  NeedBasedAccessRequestSent,
  RoleCreated,
  RoleCreatedId,
  RoleData,
  RoleDeleted,
  RoleDeletedId,
  RoleMembershipChanged,
  RoleMembershipChangedId,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/common'
import {
  ParentClosePolicy,
  condition,
  defineSignal,
  executeChild,
  getExternalWorkflowHandle,
  proxyActivities,
  setHandler,
  startChild,
  workflowInfo,
} from '@temporalio/workflow'

import type * as activities from '../activities/grants.js'
import {
  detectGrantedRequests,
  processNeedBasedAccessRequest,
  processNeedBasedAccessRequestReceived,
} from './access-request.js'
import { processAdminAuthorizationGranted, processAdminAuthorizationRevoked } from './admin.js'
import { createInvitation } from './invitation.js'
import { syncReciprocalMirror } from './reciprocal.js'

const ROLE_TYPE = 'http://www.w3.org/ns/solid/interop#Role'
const SOCIAL_AGENT_TYPE = 'http://www.w3.org/ns/solid/interop#SocialAgent'
function isActivityClass(activity: ActivityData, cls: string): boolean {
  return (activity.type as ReadonlyArray<string>).includes(cls)
}

const {
  findAffectedGrantees,
  getGrantees,
  listGranteeRegistrations,
  listReciprocalRegistrations,
  findIncompleteReciprocalMirrors,
  getAuthorizations,
  getExistingGrants,
  getRegistryGrantsForGrantee,
  generateGrants,
  checkEquivalence,
  deleteAuthorizations,
  revokeGrantClosure,
  resolveGranteeKind,
  findRoleUsage,
  createRoleAtId,
  storeAccessGrant,
  createAcr,
  replaceAccessGrantsOnRegistration,
  getPendingDelegatedGrantsUpdates,
  getPendingActivities,
  resolveAuthorizationGrantee,
  storeAuthorizationGranted,
  updateRoleInRegistry,
  deleteRoleFromRegistry,
  markActivitiesDone,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: '1 minute',
})

async function storeGrantAndAcr(grant: FinalGrantData, registryOwner?: string) {
  const payload = registryOwner ? { ...grant, registryOwner } : grant
  await storeAccessGrant(payload)
  await createAcr(payload)
}

function delegatedGrantBodies(grant: GrantData): Array<FinalGrantData> {
  if (!grant.id) {
    throw new Error('generated delegated grant has no id')
  }
  const embedded = ((grant.hasInheritingGrant ?? []) as Array<unknown>).filter(
    (child): child is GrantData => typeof child === 'object' && child !== null
  )
  const children = embedded.flatMap((child) => delegatedGrantBodies(child))
  const childIds = embedded.map((child) => child.id).filter((id): id is string => Boolean(id))
  const { hasInheritingGrant: _embedded, ...rest } = grant
  return [
    {
      ...rest,
      id: grant.id,
      ...(childIds.length ? { hasInheritingGrant: childIds } : {}),
    },
    ...children,
  ]
}

export const delegatedGrantsUpdatedSignal = defineSignal<[]>('delegatedGrantsUpdatedSignal')

export const reconcileMirrorSignal = defineSignal<[]>('reconcileMirrorSignal')

const CONSUMER_IDLE_TIMEOUT = '3 seconds'

export async function processDelegatedGrantsUpdated(
  payload: activities.DelegatedGrantsConsumerInput
): Promise<void> {
  let idle = false
  let forceSync = payload.forceSync === true
  setHandler(delegatedGrantsUpdatedSignal, () => {
    idle = false
  })
  setHandler(reconcileMirrorSignal, () => {
    idle = false
    forceSync = true
  })
  while (true) {
    const pending = await getPendingDelegatedGrantsUpdates(payload)
    if (pending.length === 0) {
      if (!forceSync) {
        idle = true
        const signaled = await condition(() => !idle, CONSUMER_IDLE_TIMEOUT)
        if (!signaled) {
          break
        }
        continue
      }
      // oxlint-disable-next-line no-useless-assignment -- loop-carried flag: the next iteration reads it to choose between idling and another forced sync
      forceSync = false
    }
    const mirror = await executeChild(syncReciprocalMirror, {
      taskQueue: 'reciprocal-registration',
      args: [{ webId: payload.webId, peerId: payload.peerId }],
    })
    if (!mirror.peerGone) {
      await updateDelegatedGrants({ webId: payload.webId, peerId: payload.peerId })
    }
    if (pending.length > 0) {
      await markActivitiesDone({ webId: payload.webId, activities: pending })
    }
    forceSync = false
  }
}

async function forceMirrorSync(webId: SocialAgentId, peerId: SocialAgentId): Promise<void> {
  const workflowId = `delegated-grants:${webId.id}:${peerId.id}`
  const start = (): Promise<void> =>
    executeChild(processDelegatedGrantsUpdated, {
      workflowId,
      args: [{ webId, peerId, forceSync: true }],
    }).then(() => undefined)
  const signal = (): Promise<void> =>
    getExternalWorkflowHandle(workflowId).signal(reconcileMirrorSignal)
  try {
    await start()
    return
  } catch (error) {
    if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
      throw error
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await signal()
      return
    } catch {
      try {
        await start()
        return
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
          throw error
        }
      }
    }
  }
}

export async function reconcilePeerMirrors(payload: { webId: SocialAgentId }): Promise<void> {
  const pairs = await listReciprocalRegistrations({ webId: payload.webId })
  await Promise.all(pairs.map((pair) => forceMirrorSync(payload.webId, pair.peerId)))
}

export async function createGrantsForAuthorization(
  payload: activities.CreateGrantsInput
): Promise<void> {
  const grantees = await getGrantees({
    webId: payload.webId,
    grantee: payload.authorizationGrantee,
  })
  await Promise.all(
    grantees.map((grantee) =>
      executeChild(createGrantsForAgent, {
        args: [
          {
            webId: payload.webId,
            grantee,
          },
        ],
      })
    )
  )
}

export async function processAuthorizationGranted(
  webId: SocialAgentId,
  dataAuthorizations: AuthorizationGranted['object'],
  activity: AuthorizationGrantedId
): Promise<void> {
  const byGrantee = new Map<string, Array<DataAuthorizationData>>()
  for (const dataAuthorization of dataAuthorizations) {
    const group = byGrantee.get(dataAuthorization.grantee) ?? []
    group.push(dataAuthorization)
    byGrantee.set(dataAuthorization.grantee, group)
  }
  const groups = [...byGrantee.values()]
  await Promise.all(
    groups.map((group) =>
      executeChild(processGranteeAuthorization, {
        args: [{ webId, dataAuthorizations: group }],
      })
    )
  )
  await markActivitiesDone({ webId, activities: [activity] })
}

export async function processGranteeAuthorization(
  input: activities.ProcessGranteeAuthorizationInput
): Promise<void> {
  const { webId, dataAuthorizations } = input
  if (dataAuthorizations.length > 0) {
    await storeAuthorizationGranted({
      webId,
      dataAuthorizations: dataAuthorizations as Array<FinalDataAuthorizationData>,
    })
  }
  const authorizationGrantee = await resolveAuthorizationGrantee({
    webId,
    object: dataAuthorizations,
  })
  if (!authorizationGrantee) {
    return
  }
  await createGrantsForAuthorization({ webId, authorizationGrantee })
}

export async function updateDelegatedGrants(
  payload: activities.FindAffectedAuthorizationsInput
): Promise<void> {
  const grantees = await findAffectedGrantees(payload)
  await Promise.all(
    grantees.map((authorizationGrantee) =>
      executeChild(createGrantsForAuthorization, {
        args: [
          {
            webId: payload.webId,
            authorizationGrantee,
          },
        ],
      })
    )
  )
  if (payload.activityId) {
    await markActivitiesDone({
      webId: payload.webId,
      activities: [{ id: payload.activityId }],
    })
  }
  await startChild(detectGrantedRequests, {
    taskQueue: 'create-grants',
    args: [payload.webId],
    workflowId: `${workflowInfo().workflowId}-granted-detection`,
    parentClosePolicy: ParentClosePolicy.ABANDON,
    retry: { maximumAttempts: 3 },
  })
}

export async function createRole(
  webId: SocialAgentId,
  role: RoleData,
  activity: RoleCreatedId
): Promise<void> {
  await createRoleAtId({ webId, role })
  await markActivitiesDone({ webId, activities: [activity] })
}

export async function processRoleMembershipChange(
  webId: SocialAgentId,
  role: RoleData,
  activity: RoleMembershipChangedId
): Promise<void> {
  const beforeMembers = new Set(await updateRoleInRegistry({ webId, role }))
  const afterMembers = new Set(role.members)
  const changed = [
    ...[...beforeMembers].filter((member) => !afterMembers.has(member)),
    ...[...afterMembers].filter((member) => !beforeMembers.has(member)),
  ]
  const usage = await findRoleUsage({ webId, roleId: { id: role.id, type: role.type } })
  const affected: Array<AgentId> = []
  const seen = new Set<string>()
  const add = (agent: AgentId) => {
    if (seen.has(agent.id)) {
      return
    }
    seen.add(agent.id)
    affected.push(agent)
  }
  if (usage.usedAsGrantee) {
    for (const member of changed) {
      add({ id: member, type: [SOCIAL_AGENT_TYPE] })
    }
  }
  for (const grantee of usage.affectedGrantees) {
    if (grantee.type.includes(ROLE_TYPE)) {
      const members = await getGrantees({ webId, grantee })
      for (const member of members) {
        add(member)
      }
    } else {
      add(grantee)
    }
  }
  await Promise.all(
    affected.map((grantee) =>
      executeChild(createGrantsForAgent, {
        args: [
          {
            webId,
            grantee,
          },
        ],
      })
    )
  )
  await markActivitiesDone({ webId, activities: [activity] })
}

export async function processRoleDeletion(
  webId: SocialAgentId,
  role: RoleData,
  activity: RoleDeletedId
): Promise<void> {
  const usage = await findRoleUsage({ webId, roleId: { id: role.id, type: role.type } })
  await deleteAuthorizations({ webId, authorizations: usage.authorizations })
  await deleteRoleFromRegistry({ webId, role })
  const affected: Array<AgentId> = []
  const seen = new Set<string>()
  const add = (agent: AgentId) => {
    if (seen.has(agent.id)) {
      return
    }
    seen.add(agent.id)
    affected.push(agent)
  }
  if (usage.usedAsGrantee) {
    for (const member of role.members) {
      add({ id: member, type: [SOCIAL_AGENT_TYPE] })
    }
  }
  for (const grantee of usage.affectedGrantees) {
    if (grantee.type.includes(ROLE_TYPE)) {
      const members = await getGrantees({ webId, grantee })
      for (const member of members) {
        add(member)
      }
    } else {
      add(grantee)
    }
  }
  await Promise.all(
    affected.map((grantee) =>
      executeChild(createGrantsForAgent, {
        args: [
          {
            webId,
            grantee,
          },
        ],
      })
    )
  )
  await markActivitiesDone({ webId, activities: [activity] })
}

export async function reconcileActivities(payload: { webId: SocialAgentId }): Promise<void> {
  const pending = await getPendingActivities({ webId: payload.webId })
  const roleActivities: Array<ActivityData> = []
  for (const activity of pending) {
    if (isActivityClass(activity, 'AuthorizationGranted')) {
      const granted = activity as AuthorizationGranted
      await executeChild(processAuthorizationGranted, {
        args: [payload.webId, granted.object, { id: activity.id, type: [...granted.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'AuthorizationDenied')) {
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'AuthorizationRevoked')) {
      const revoked = activity as AuthorizationRevoked
      await executeChild(processAuthorizationRevoked, {
        args: [
          payload.webId,
          revoked.object,
          revoked.grantee,
          { id: activity.id, type: [...revoked.type] },
        ],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (
      isActivityClass(activity, 'RoleMembershipChanged') ||
      isActivityClass(activity, 'RoleDeleted')
    ) {
      roleActivities.push(activity)
    } else if (isActivityClass(activity, 'DelegatedGrantsUpdated')) {
      const decoded = activity as DelegatedGrantsUpdated
      try {
        await executeChild(processDelegatedGrantsUpdated, {
          workflowId: `delegated-grants:${payload.webId.id}:${decoded.target}`,
          args: [
            {
              webId: payload.webId,
              peerId: { id: decoded.target, type: [SOCIAL_AGENT_TYPE] },
            },
          ],
        })
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
          throw error
        }
      }
    } else if (isActivityClass(activity, 'NeedBasedAccessRequestReceived')) {
      const received = activity as NeedBasedAccessRequestReceived
      await executeChild(processNeedBasedAccessRequestReceived, {
        args: [payload.webId, received.object, { id: activity.id, type: [...received.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'NeedBasedAccessRequestSent')) {
      const sent = activity as NeedBasedAccessRequestSent
      await executeChild(processNeedBasedAccessRequest, {
        args: [payload.webId, sent.object, { id: activity.id, type: [...sent.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'RoleCreated')) {
      const created = activity as RoleCreated
      await executeChild(createRole, {
        args: [payload.webId, created.object, { id: activity.id, type: [...created.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'AdminAuthorizationGranted')) {
      const recorded = activity as AdminAuthorizationGranted
      await executeChild(processAdminAuthorizationGranted, {
        args: [payload.webId, recorded.object, { id: activity.id, type: [...recorded.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'AdminAuthorizationRevoked')) {
      const revoked = activity as AdminAuthorizationRevoked
      await executeChild(processAdminAuthorizationRevoked, {
        args: [payload.webId, revoked.object, { id: activity.id, type: [...revoked.type] }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    } else if (isActivityClass(activity, 'InvitationCreated')) {
      const decoded = activity as InvitationCreated
      await executeChild(createInvitation, {
        args: [payload.webId.id, decoded.object, { id: activity.id, type: decoded.type }],
      })
      await markActivitiesDone({ webId: payload.webId, activities: [activity] })
    }
  }
  for (const activity of roleActivities) {
    if (isActivityClass(activity, 'RoleMembershipChanged')) {
      const roleActivity = activity as RoleMembershipChanged
      await executeChild(processRoleMembershipChange, {
        args: [
          payload.webId,
          roleActivity.object,
          { id: activity.id, type: [...roleActivity.type] },
        ],
      })
    } else {
      const roleActivity = activity as RoleDeleted
      await executeChild(processRoleDeletion, {
        args: [
          payload.webId,
          roleActivity.object,
          { id: activity.id, type: [...roleActivity.type] },
        ],
      })
    }
    await markActivitiesDone({ webId: payload.webId, activities: [activity] })
  }

  const incompleteMirrors = await findIncompleteReciprocalMirrors({ webId: payload.webId })
  for (const pair of incompleteMirrors) {
    await forceMirrorSync(payload.webId, pair.peerId)
  }

  const grantees = await listGranteeRegistrations({ webId: payload.webId })
  for (const grantee of grantees) {
    await executeChild(reconcileGrantsForGrantee, {
      args: [{ webId: payload.webId, grantee }],
    })
  }
}

export async function reconcileGrantsForGrantee(
  payload: activities.CreateGrantsForAgentInput
): Promise<void> {
  const authorizations = await getAuthorizations({
    webId: payload.webId,
    peerId: payload.grantee,
  })
  const projected = await getExistingGrants({ webId: payload.webId, peerId: payload.grantee })
  const orphans = await getRegistryGrantsForGrantee({
    webId: payload.webId,
    grantee: payload.grantee,
  })
  const existingById = new Map<string, GrantId>()
  for (const grant of [...projected, ...orphans]) {
    if (grant.id) {
      existingById.set(grant.id, grant)
    }
  }
  const existing = [...existingById.values()]

  const generated: GeneratedGrants =
    authorizations.length === 0
      ? { sourceGrants: [], delegatedGrants: [] }
      : await generateGrants({
          webId: payload.webId,
          grantee: payload.grantee,
          dataAuthorizations: authorizations,
        })

  const { reusedSourceIds, reusedDelegatedIndexes, reusedExisting } = await checkEquivalence({
    webId: payload.webId,
    grantee: payload.grantee,
    generated,
    existing,
    ownGrantIds: orphans.map((grant) => grant.id).filter(Boolean),
  })
  const reusedSource = new Set(reusedSourceIds)
  const reusedDelegated = new Set(reusedDelegatedIndexes)
  const reusedExistingIds = new Set(reusedExisting.map((grant) => grant.id))
  const removeIds = existing.filter((grant) => !grant.id || !reusedExistingIds.has(grant.id))

  if (removeIds.length > 0) {
    await revokeGrantClosure({ webId: payload.webId, grants: removeIds })
  }

  const newGrantIds: Array<GrantId> = []
  for (const grant of generated.sourceGrants) {
    if (reusedSource.has(grant.id)) {
      continue
    }
    await storeGrantAndAcr(grant)
    newGrantIds.push({ id: grant.id, type: grant.type })
  }

  for (const [index, grant] of generated.delegatedGrants.entries()) {
    if (reusedDelegated.has(index)) {
      continue
    }
    for (const body of delegatedGrantBodies(grant)) {
      await storeGrantAndAcr(body, payload.webId.id)
      newGrantIds.push({ id: body.id, type: body.type })
    }
  }

  await replaceAccessGrantsOnRegistration({
    webId: payload.webId,
    grantee: payload.grantee,
    grants: [...newGrantIds, ...reusedExisting],
  })
}

export async function createGrantsForAgent(
  payload: activities.CreateGrantsForAgentInput
): Promise<void> {
  return reconcileGrantsForGrantee(payload)
}

export async function processAuthorizationRevoked(
  webId: SocialAgentId,
  authorizations: Array<DataAuthorizationRef>,
  grantee: string,
  activity: { id: string; type: Array<string> }
): Promise<void> {
  await deleteAuthorizations({ webId, authorizations })
  const granteeKind = await resolveGranteeKind({ webId, grantee })
  const grantees = await getGrantees({ webId, grantee: granteeKind })
  for (const affected of grantees) {
    await executeChild(reconcileGrantsForGrantee, {
      args: [{ webId, grantee: affected }],
    })
  }
  await markActivitiesDone({ webId, activities: [activity] })
}
