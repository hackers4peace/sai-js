import type {
  ApplicationList,
  Authorization,
  AuthorizationData,
  AuthorizationList,
  DataInstanceList,
  DataRegistryList,
  InvitationAcceptedMessage,
  InvitationCreatedMessage,
  Resource,
  Role,
  RoleCreatedMessage,
  RoleDeletedMessage,
  RoleList,
  ShareAuthorization,
  ShareAuthorizationConfirmation,
  SocialAgentInvitationList,
  SocialAgentList,
  UnregisteredApplication,
} from '@janeirodigital/sai-api-messages'
import { IRI } from '@janeirodigital/sai-api-messages'
import type * as S from 'effect/Schema'
import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

import * as effect from '@/effect'
import type { ActivityEvent } from '@/events'

import { useCoreStore } from './core'

export const useAppStore = defineStore('app', () => {
  const coreStore = useCoreStore()
  const lang = ref('en')
  const context = ref<string | null>(null)
  const resource = ref<S.Schema.Type<typeof Resource> | null>(null)
  const shareAuthorizationConfirmation = ref<S.Schema.Type<
    typeof ShareAuthorizationConfirmation
  > | null>(null)
  const authorizationData = ref<S.Schema.Type<typeof AuthorizationData> | null>(null)
  const authorizationList = ref<S.Schema.Type<typeof AuthorizationList>>([])
  let authorizationsGrantee: string | undefined
  let authorizationsRequest = 0
  const accessRequestIriRef = ref<string | undefined>()
  const socialAgentList = ref<S.Schema.Type<typeof SocialAgentList>>([])
  const roleList = ref<S.Schema.Type<typeof RoleList>>([])
  const application = ref<S.Schema.Type<typeof UnregisteredApplication>>()
  const loadedDataInstances = reactive<Record<string, S.Schema.Type<typeof DataInstanceList>>>({})
  const applicationList = ref<S.Schema.Type<typeof ApplicationList>>([])
  const dataRegistryList = reactive<Record<string, S.Schema.Type<typeof DataRegistryList>>>({})
  const invitationList = ref<S.Schema.Type<S.mutable<typeof SocialAgentInvitationList>>>([])

  function currentContext(): string {
    return context.value ?? coreStore.userId ?? ''
  }

  function setContext(webId: string | null) {
    context.value = webId
  }

  const contexts = ref<Array<{ webId: string; label: string }>>([])

  interface ActivityClaim {
    context: string
    type: string
    activityId?: string
    object?: string
    boundActivityId?: string
    status: 'pending' | 'done'
  }

  const streamActivities = reactive<Record<string, ActivityEvent>>({})
  const claims: Array<ActivityClaim> = []
  const activitySnackbar = reactive({
    visible: false,
    status: 'pending',
    claim: null as ActivityClaim | null,
  })

  function scheduleSnackbarHide() {
    window.setTimeout(() => {
      if (!activitySnackbar.visible) {
        return
      }
      activitySnackbar.visible = false
      activitySnackbar.claim = null
    }, 5000)
  }

  function bindClaim(claim: ActivityClaim) {
    const found = claim.boundActivityId
      ? streamActivities[claim.boundActivityId]
      : claim.activityId
        ? streamActivities[claim.activityId]
        : Object.values(streamActivities).find(
            (a) =>
              a.actor === claim.context &&
              a.type.includes(claim.type) &&
              (claim.object === undefined || a.object === claim.object)
          )
    if (!found) {
      return
    }
    claim.boundActivityId = found.id
    const event = streamActivities[found.id]
    if (event.status === 'done') {
      claim.status = 'done'
      if (activitySnackbar.claim === claim) {
        activitySnackbar.status = 'done'
        scheduleSnackbarHide()
      }
    }
  }

  function recordActivity(activity: ActivityEvent) {
    streamActivities[activity.id] = activity
    for (const claim of claims) {
      bindClaim(claim)
    }
  }

  function claimActivity(expected: {
    context: string
    type: string
    object?: string
    activityId?: string
  }) {
    const claim = reactive<ActivityClaim>({ ...expected, status: 'pending' })
    claims.push(claim)
    bindClaim(claim)
    activitySnackbar.claim = claim
    activitySnackbar.status = claim.status
    activitySnackbar.visible = true
    return claim
  }

  async function listSocialAgents(force = false) {
    if (!socialAgentList.value.length || force) {
      socialAgentList.value = await effect.listSocialAgents(lang.value, currentContext())
      if (currentContext() === coreStore.userId) {
        contexts.value = [
          { webId: coreStore.userId, label: coreStore.userId },
          ...socialAgentList.value
            .filter((agent) => agent.adminOf)
            .map((agent) => ({ webId: agent.id, label: agent.label })),
        ]
      }
    }
  }

  async function switchContext(webId: string) {
    const previous = context.value
    setContext(webId)
    clearAuthorizations()
    try {
      await listSocialAgents(true)
      await listApplications(true)
      await listRoles(true)
      await listSocialAgentInvitations(true)
    } catch (error) {
      console.error(error)
      setContext(previous)
      await listSocialAgents(true)
    }
  }

  async function getResource(resourceId: string) {
    resource.value = await effect.getResource(resourceId, lang.value, currentContext())
  }

  async function shareResource(shareAuthorization: S.Schema.Type<typeof ShareAuthorization>) {
    shareAuthorizationConfirmation.value = await effect.shareResource(
      shareAuthorization,
      currentContext()
    )
  }

  async function getAuthoriaztion(
    agentId: string,
    preferredLang = lang.value,
    accessNeedGroupIri?: string,
    accessRequestIri?: string
  ) {
    accessRequestIriRef.value = accessRequestIri
    authorizationData.value = await effect.getAuthoriaztionData(
      agentId,
      preferredLang,
      currentContext(),
      accessNeedGroupIri,
      accessRequestIri
    )
  }

  async function listDataInstances(agentId: string, registrationId: string) {
    const dataInstances = await effect.listDataInstances(
      IRI.make(agentId),
      IRI.make(registrationId),
      currentContext()
    )
    loadedDataInstances[registrationId] = [...dataInstances]
  }

  async function listApplications(force = false) {
    if (!applicationList.value.length || force) {
      applicationList.value = await effect.listApplications(currentContext())
    }
  }

  function clearAuthorizations() {
    authorizationsGrantee = undefined
    authorizationsRequest++
    authorizationList.value = []
  }

  async function listAuthorizations(grantee: string) {
    const request = ++authorizationsRequest
    authorizationsGrantee = grantee
    const list = await effect.listAuthorizations(grantee, coreStore.lang, currentContext())
    if (request !== authorizationsRequest) {
      return
    }
    authorizationList.value = list
  }

  async function refreshAuthorizations() {
    if (!authorizationsGrantee) {
      return
    }
    await listAuthorizations(authorizationsGrantee)
  }

  async function listRoles(force = false) {
    if (!roleList.value.length || force) {
      roleList.value = await effect.listRoles(lang.value, currentContext())
    }
  }

  async function createRole(
    label: string,
    members: ReadonlyArray<S.Schema.Type<typeof IRI>>
  ): Promise<S.Schema.Type<typeof RoleCreatedMessage>> {
    const result = await effect.createRole(label, members, currentContext())
    claimActivity({
      context: currentContext(),
      type: 'RoleCreated',
      activityId: result.activityId,
    })
    return result
  }

  async function updateRole(
    id: S.Schema.Type<typeof IRI>,
    label: string,
    members: ReadonlyArray<S.Schema.Type<typeof IRI>>
  ): Promise<S.Schema.Type<typeof Role>> {
    const role = await effect.updateRole(id, label, members, currentContext())
    void listRoles(true)
    return role
  }

  async function deleteRole(
    id: S.Schema.Type<typeof IRI>
  ): Promise<S.Schema.Type<typeof RoleDeletedMessage>> {
    const result = await effect.deleteRole(id, currentContext())
    claimActivity({
      context: currentContext(),
      type: 'RoleDeleted',
      activityId: result.activityId,
    })
    return result
  }

  async function listSocialAgentInvitations(force = false) {
    if (!invitationList.value.length || force) {
      invitationList.value = [
        ...(await effect.listSocialAgentInvitations(lang.value, currentContext())),
      ]
    }
  }

  async function authorizeApp(authorization: S.Schema.Type<typeof Authorization>) {
    const { activityId } = await effect.authorizeApp(
      authorization,
      currentContext(),
      accessRequestIriRef.value
    )
    claimActivity({ context: currentContext(), type: 'AuthorizationGranted', activityId })
    void listApplications(true)
    void listSocialAgents(true)
    void listRoles(true)
  }

  async function revokeAuthorizations(authorizations: ReadonlyArray<string>) {
    const { activityId } = await effect.revokeAuthorizations(authorizations, currentContext())
    if (activityId) {
      claimActivity({ context: currentContext(), type: 'AuthorizationRevoked', activityId })
    } else {
      void refreshAuthorizations()
    }
    void listSocialAgents(true)
    void listApplications(true)
  }

  async function requestAccess(applicationId: string, agentId: string) {
    await effect.requestAccessUsingApplicationNeeds(applicationId, agentId, currentContext())
    void listSocialAgents(true)
  }

  async function archiveAccessRequest(request: string) {
    await effect.archiveAccessRequest(request, currentContext())
    void listSocialAgents(true)
  }

  async function getUnregisteredApplication(applicationId: string) {
    application.value = await effect.getUnregisteredApplication(applicationId)
  }

  async function listDataRegistries(agentId: string, preferedLang = 'en') {
    const dataRegistries = await effect.listDataRegistries(agentId, preferedLang, currentContext())
    dataRegistryList[agentId] = [...dataRegistries]
  }

  async function createInvitation(
    label: string,
    note?: string
  ): Promise<S.Schema.Type<typeof InvitationCreatedMessage>> {
    const result = await effect.createInvitation(label, note, lang.value, currentContext())
    claimActivity({
      context: currentContext(),
      type: 'InvitationCreated',
      activityId: result.activityId,
    })
    return result
  }

  async function acceptInvitation(
    capabilityUrl: string,
    label: string,
    note?: string
  ): Promise<S.Schema.Type<typeof InvitationAcceptedMessage>> {
    const result = await effect.acceptInvitation(
      capabilityUrl,
      label,
      note,
      lang.value,
      currentContext()
    )
    claimActivity({
      context: currentContext(),
      type: 'InvitationAccepted',
      activityId: result.activityId,
    })
    void listSocialAgents(true)
    return result
  }

  async function toggleAdmin(webId: string, admin: boolean): Promise<void> {
    if (admin) {
      const result = await effect.addAdmin(webId, currentContext())
      claimActivity({
        context: currentContext(),
        type: 'AdminAuthorizationGranted',
        activityId: result.activityId,
      })
    } else {
      const result = await effect.removeAdmin(webId, currentContext())
      claimActivity({
        context: currentContext(),
        type: 'AdminAuthorizationRevoked',
        activityId: result.activityId,
      })
    }
  }

  return {
    lang,
    context,
    contexts,
    resource,
    authorizationData,
    authorizationList,
    loadedDataInstances,
    socialAgentList,
    roleList,
    application,
    applicationList,
    dataRegistryList,
    shareAuthorizationConfirmation,
    invitationList,
    activitySnackbar,
    recordActivity,
    claimActivity,
    setContext,
    switchContext,
    currentContext,
    toggleAdmin,
    getResource,
    shareResource,
    getAuthoriaztion,
    clearAuthorizations,
    listAuthorizations,
    refreshAuthorizations,
    listDataInstances,
    authorizeApp,
    revokeAuthorizations,
    requestAccess,
    archiveAccessRequest,
    listSocialAgents,
    listRoles,
    createRole,
    updateRole,
    deleteRole,
    getUnregisteredApplication,
    listApplications,
    listDataRegistries,
    createInvitation,
    listSocialAgentInvitations,
    acceptInvitation,
  }
})
