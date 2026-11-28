import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import {
  WebIdProfile,
  getAdminGrantIris,
  getAccessGrantIris,
} from '@janeirodigital/interop-data-model'
import type {
  InvitationAccepted,
  SocialAgentRegistrationData,
} from '@janeirodigital/interop-data-model'
const loadWebIdProfile = loader(WebIdProfile.fromJsonLd)

import { INTEROP, loader, pickLanguage } from '@janeirodigital/interop-utils'
import { IRI, InvitationAcceptedMessage, SocialAgent } from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import {
  findSocialAgentRegistration as findRegistrationFromSparql,
  getLinkedGrantOwners,
  getOpenAccessRequestsOnRegistry,
  getOpenSentAccessRequests,
  getRegistrationLinks,
  getSocialAgentRegistration as getRegistrationFromSparql,
  listContained,
  sparqlTransportFor,
} from './queries/org.js'

async function reciprocalAdminMarkers(
  ctx: ResolvedContext,
  registration: SocialAgentRegistrationData
): Promise<boolean> {
  if (!registration.reciprocalRegistration) {
    return false
  }
  const links = await getRegistrationLinks(
    sparqlTransportFor(ctx),
    registration.reciprocalRegistration,
    INTEROP.hasAdminGrant
  )
  return links.length > 0
}

async function listSocialAgentRegistrations(
  ctx: ResolvedContext
): Promise<Array<SocialAgentRegistrationData>> {
  const transport = sparqlTransportFor(ctx)
  const iris = await listContained(transport, ctx.registrySet.hasSocialAgentRegistry.id)
  return Promise.all(iris.map((iri) => getRegistrationFromSparql(transport, iri)))
}

export { listSocialAgentRegistrations }

export const findSocialAgentRegistrationInContext = async (
  ctx: ResolvedContext,
  webId: string
): Promise<SocialAgentRegistrationData | undefined> => {
  return findRegistrationFromSparql(
    sparqlTransportFor(ctx),
    ctx.registrySet.hasSocialAgentRegistry.id,
    webId
  )
}

export type AccessRequestsByGrantee = Map<string, Array<string>>

export type SentAccessRequestsByDataOwner = Map<string, Array<string>>

export const buildSocialAgentProfile = async (
  registration: SocialAgentRegistrationData,
  ctx: ResolvedContext,
  personal = true,
  lang = '',
  accessRequestsByGrantee: AccessRequestsByGrantee = new Map(),
  sentAccessRequestsByDataOwner: SentAccessRequestsByDataOwner = new Map()
) => {
  const admin = getAdminGrantIris(registration).length > 0
  const adminOf = await reciprocalAdminMarkers(ctx, registration)

  return SocialAgent.make({
    id: IRI.make(registration.registeredAgent),
    label: pickLanguage(registration.label, lang) ?? '',
    note: registration.note,
    accessRequestsReceived: (accessRequestsByGrantee.get(registration.registeredAgent) ?? []).map(
      (id) => IRI.make(id)
    ),
    accessRequestsSent: (sentAccessRequestsByDataOwner.get(registration.registeredAgent) ?? []).map(
      (id) => IRI.make(id)
    ),
    admin,
    adminOf,
    accessGrant: getAccessGrantIris(registration)[0],
  })
}

export const getSocialAgents = async (ctx: ResolvedContext, lang: string) => {
  const personal = ctx.webId === ctx.userWebId
  const transport = sparqlTransportFor(ctx)
  const registrations = await listSocialAgentRegistrations(ctx)

  const openAccessRequests = ctx.registrySet.hasAccessRequestRegistry
    ? await getOpenAccessRequestsOnRegistry(transport, ctx.registrySet.hasAccessRequestRegistry.id)
    : []
  const accessRequestsByGrantee: AccessRequestsByGrantee = new Map()
  for (const request of openAccessRequests) {
    const list = accessRequestsByGrantee.get(request.grantee) ?? []
    list.push(request.id)
    accessRequestsByGrantee.set(request.grantee, list)
  }

  const openSentAccessRequests =
    personal && ctx.registrySet.hasActivityRegistry
      ? await getOpenSentAccessRequests(transport)
      : []
  const sentAccessRequestsByDataOwner: SentAccessRequestsByDataOwner = new Map()
  for (const request of openSentAccessRequests) {
    const list = sentAccessRequestsByDataOwner.get(request.dataOwner) ?? []
    list.push(request.request)
    sentAccessRequestsByDataOwner.set(request.dataOwner, list)
  }

  const profiles: Array<Awaited<ReturnType<typeof buildSocialAgentProfile>>> = []
  for (const registration of registrations) {
    profiles.push(
      await buildSocialAgentProfile(
        registration,
        ctx,
        personal,
        lang,
        accessRequestsByGrantee,
        sentAccessRequestsByDataOwner
      )
    )
  }

  const seenIds = new Set(profiles.map((p) => p.id))
  for (const registration of registrations) {
    if (!registration.reciprocalRegistration) {
      continue
    }
    const owners = await getLinkedGrantOwners(transport, registration.reciprocalRegistration)
    for (const owner of owners) {
      const ownerIri = IRI.make(owner)
      if (seenIds.has(ownerIri)) {
        continue
      }
      seenIds.add(ownerIri)
      const profile = await loadWebIdProfile(ownerIri, ctx.session.fetch).catch(() => undefined)
      const label = pickLanguage(profile?.label, lang) ?? owner
      profiles.push(
        SocialAgent.make({
          id: ownerIri,
          label,
          accessRequestsReceived: [],
          accessRequestsSent: [],
          admin: false,
          adminOf: false,
        })
      )
    }
  }

  return profiles
}

export async function acceptInvitation(
  ctx: ResolvedContext,
  invitation: { capabilityUrl: string; label: string; note?: string },
  lang: string
): Promise<Schema.Type<typeof InvitationAcceptedMessage>> {
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const activity: Omit<InvitationAccepted, 'id'> = {
    type: ['Activity', 'InvitationAccepted', 'as:Accept'],
    actor: ctx.webId,
    object: {
      id: `urn:uuid:${ctx.session.randomUUID()}`,
      type: [INTEROP.SocialAgentInvitation],
      capabilityUrl: invitation.capabilityUrl,
      label: lang ? { [lang]: invitation.label } : { '@none': invitation.label },
      note: invitation.note,
    },
    createdAt: new Date().toISOString(),
  }
  const created = await ActivityRegistry.createActivity(
    activityRegistry,
    {
      fetch: ctx.session.fetch,
      randomUUID: ctx.session.randomUUID,
      identifierStrategies: ctx.session.identifierStrategies,
    },
    activity
  )
  return InvitationAcceptedMessage.make({ accepted: true, activityId: IRI.make(created.id) })
}
