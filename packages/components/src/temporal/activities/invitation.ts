import type { CreateInvitationPojo } from '@janeirodigital/interop-data-model'
import { SocialAgentInvitation, dataModelContext } from '@janeirodigital/interop-data-model'
import { loader, withContext } from '@janeirodigital/interop-utils'
const loadSocialAgentInvitation = loader(SocialAgentInvitation.fromJsonLd)

import { buildSessionManager } from '../../builders/sessionManager.js'
import { invitationUrl } from '../../util/uriTemplates.js'

export async function createSocialAgentInvitation(
  webId: string,
  invitation: CreateInvitationPojo
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(webId)
  const existing = await loadSocialAgentInvitation(invitation.id, session.fetch).catch(
    (): undefined => undefined
  )
  if (existing) {
    return
  }
  const capabilityUrl = invitationUrl(webId)
  await session.createIdentifierResource(
    session.registrySet.hasInvitationRegistry.id,
    invitation.id,
    false,
    withContext(dataModelContext, { ...invitation, capabilityUrl })
  )
}
