import { ActivityRegistry, setRegisteredAgent } from '@janeirodigital/interop-authorization-agent'
import type { AgentRegistrationAdded } from '@janeirodigital/interop-data-model'
import { INTEROP } from '@janeirodigital/interop-utils'
import {
  BasicRepresentation,
  ForbiddenHttpError,
  OkResponseDescription,
  OperationHttpHandler,
} from '@solid/community-server'
import type {
  CredentialsExtractor,
  OperationHttpHandlerInput,
  ResponseDescription,
} from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'

import type { SessionManager } from './SessionManager'

export class InvitationHandler extends OperationHttpHandler {
  protected readonly logger = getLoggerFor(this)
  public constructor(
    private readonly credentialsExtractor: CredentialsExtractor,
    private readonly sessionManager: SessionManager
  ) {
    super()
  }
  public async handle({
    operation,
    request,
  }: OperationHttpHandlerInput): Promise<ResponseDescription> {
    const credentials = await this.credentialsExtractor.handleSafe(request)
    if (!credentials.agent?.webId) {
      throw new ForbiddenHttpError()
    }
    const capabilityUrl = operation.target.path
    const invitedId = credentials.agent.webId
    const regex = /[^/]+$/
    const encoded = capabilityUrl.match(regex)[0].split('.')[0]
    const inviteeId = Buffer.from(encoded, 'base64url').toString('utf8')
    const sai = await this.sessionManager.getSession(inviteeId)

    const socialAgentInvitation = await sai.findSocialAgentInvitation(capabilityUrl)
    if (!socialAgentInvitation) {
      throw new Error(`Social Agent Invitation not found! (capabilityUrl: ${capabilityUrl})`)
    }

    const existing = await sai.findSocialAgentRegistration(invitedId)
    if (!existing) {
      const registrationId = await sai.mintIdentifier(
        sai.registrySet.hasSocialAgentRegistry.id,
        true
      )
      const activityRegistry = sai.registrySet.hasActivityRegistry
      if (!activityRegistry) {
        throw new Error('activity registry not found in registry set')
      }
      const activity: Omit<AgentRegistrationAdded, 'id'> = {
        type: ['Activity', 'AgentRegistrationAdded', 'as:Add'],
        actor: sai.webId,
        object: {
          id: registrationId,
          type: [INTEROP.SocialAgentRegistration],
          registeredAgent: invitedId,
          label: socialAgentInvitation.label,
          note: socialAgentInvitation.note,
        },
        createdAt: new Date().toISOString(),
      }
      await ActivityRegistry.createActivity(
        activityRegistry,
        {
          fetch: sai.fetch,
          randomUUID: sai.randomUUID,
          identifierStrategies: sai.identifierStrategies,
        },
        activity
      )
    }

    await setRegisteredAgent(socialAgentInvitation, sai.fetch, invitedId)

    const representation = new BasicRepresentation(inviteeId, operation.target, 'text/plain')
    return new OkResponseDescription(representation.metadata, representation.data)
  }
}
