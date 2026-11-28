import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import type { DelegatedGrantsUpdated } from '@janeirodigital/interop-data-model'
import {
  BadRequestHttpError,
  HttpError,
  OperationHttpHandler,
  ResponseDescription,
  readableToString,
} from '@solid/community-server'
import type { CredentialsExtractor, OperationHttpHandlerInput } from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'

import type { ReciprocalWebhookStore } from './ReciprocalWebhookStore.js'
import type { SessionManager } from './SessionManager'

export class ReciprocalWebhookHandler extends OperationHttpHandler {
  protected readonly logger = getLoggerFor(this)
  public constructor(
    private readonly credentialsExtractor: CredentialsExtractor,
    private readonly reciprocalWebhookStore: ReciprocalWebhookStore,
    private readonly sessionManager: SessionManager
  ) {
    super()
  }
  public async handle({ operation }: OperationHttpHandlerInput): Promise<ResponseDescription> {
    const channel = await this.reciprocalWebhookStore.findBySendTo(operation.target.path)
    if (!channel) {
      throw new HttpError(410, 'GoneHttpError', `Unknown webhook channel: ${operation.target.path}`)
    }

    let requestBody: { type: string }
    try {
      requestBody = JSON.parse(await readableToString(operation.body.data))
    } catch (error) {
      throw new BadRequestHttpError(error.message)
    }
    if (requestBody.type === 'Update') {
      const session = await this.sessionManager.getSession(channel.webId)
      const activityRegistry = session.registrySet.hasActivityRegistry
      if (!activityRegistry) {
        throw new Error('activity registry not found in registry set')
      }
      const { topic } = channel.channel
      const reciprocalRegistration = Array.isArray(topic) ? (topic[0] ?? '') : topic
      const activity: Omit<DelegatedGrantsUpdated, 'id'> = {
        type: ['Activity', 'DelegatedGrantsUpdated'],
        actor: channel.webId,
        target: channel.peerId,
        object: reciprocalRegistration,
        createdAt: new Date().toISOString(),
      }
      await ActivityRegistry.createActivity(
        activityRegistry,
        {
          fetch: session.fetch,
          randomUUID: session.randomUUID,
          identifierStrategies: session.identifierStrategies,
        },
        activity
      )
    }
    return new ResponseDescription(200)
  }
}
