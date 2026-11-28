import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import type {
  CreateInvitationPojo,
  InvitationCreated,
  SocialAgentInvitationData,
} from '@janeirodigital/interop-data-model'
import { INTEROP } from '@janeirodigital/interop-utils'
import { pickLanguage } from '@janeirodigital/interop-utils'
import {
  IRI,
  InvitationCreatedMessage,
  SocialAgentInvitation,
} from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import {
  getSocialAgentInvitation as getInvitationFromSparql,
  listContained,
  sparqlTransportFor,
} from './queries/org.js'

function buildSocialAgentInvitation(
  socialAgentInvitation: SocialAgentInvitationData,
  lang: string
) {
  return SocialAgentInvitation.make({
    id: IRI.make(socialAgentInvitation.id),
    capabilityUrl: socialAgentInvitation.capabilityUrl,
    label: pickLanguage(socialAgentInvitation.label, lang) ?? '',
    note: socialAgentInvitation.note,
  })
}

export async function getSocialAgentInvitations(ctx: ResolvedContext, lang: string) {
  const transport = sparqlTransportFor(ctx)
  const invitations: Array<ReturnType<typeof buildSocialAgentInvitation>> = []
  for (const iri of await listContained(transport, ctx.registrySet.hasInvitationRegistry.id)) {
    const invitation = await getInvitationFromSparql(transport, iri)
    if (!invitation.registeredAgent) {
      invitations.push(buildSocialAgentInvitation(invitation, lang))
    }
  }
  return invitations
}

export async function createInvitation(
  ctx: ResolvedContext,
  base: { label: string; note?: string },
  lang: string
): Promise<Schema.Type<typeof InvitationCreatedMessage>> {
  const invitationRegistry = ctx.registrySet.hasInvitationRegistry
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const invitationId = await ctx.session.mintIdentifier(invitationRegistry.id)
  const object: CreateInvitationPojo = {
    id: invitationId,
    type: [INTEROP.SocialAgentInvitation],
    label: lang ? { [lang]: base.label } : { '@none': base.label },
    note: base.note,
  }
  const activity: Omit<InvitationCreated, 'id'> = {
    type: ['Activity', 'InvitationCreated', 'as:Create'],
    actor: ctx.webId,
    object,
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
  return InvitationCreatedMessage.make({
    accepted: true,
    id: IRI.make(invitationId),
    label: base.label,
    note: base.note,
    activityId: IRI.make(created.id),
  })
}
