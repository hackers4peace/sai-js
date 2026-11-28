import { PassThrough } from 'node:stream'

import {
  BasicRepresentation,
  ForbiddenHttpError,
  InternalServerError,
  OkResponseDescription,
  OperationHttpHandler,
  SOLID_HTTP,
  guardStream,
} from '@solid/community-server'
import type {
  CookieStore,
  OperationHttpHandlerInput,
  ResponseDescription,
  WebIdStore,
} from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'

import type { ActivityEvents } from './ActivityEvents.js'

export const EVENTS_HEARTBEAT_INTERVAL_MS = 30_000

export class EventsHandler extends OperationHttpHandler {
  protected readonly logger = getLoggerFor(this)
  public constructor(
    private readonly cookieStore: CookieStore,
    private readonly webIdStore: WebIdStore,
    private readonly activityEvents: ActivityEvents
  ) {
    super()
  }
  public async handle({
    operation,
    response,
  }: OperationHttpHandlerInput): Promise<ResponseDescription> {
    const cookie = operation.body.metadata.get(SOLID_HTTP.terms.accountCookie)?.value
    if (!cookie) {
      throw new ForbiddenHttpError()
    }
    const accountId = await this.cookieStore.get(cookie)
    if (!accountId) {
      throw new InternalServerError('no accountId')
    }
    const webIdLinks = await this.webIdStore.findLinks(accountId)
    const webId = webIdLinks[0]?.webId
    if (!webId) {
      throw new ForbiddenHttpError('no linked webId')
    }

    const stream = guardStream(new PassThrough())
    this.activityEvents.subscribe(webId, stream)
    stream.on('close', () => this.activityEvents.unsubscribe(webId, stream))
    stream.on('error', () => this.activityEvents.unsubscribe(webId, stream))

    try {
      stream.write('{"type":"heartbeat"}\n')
    } catch {
      stream.destroy()
    }

    const heartbeat = setInterval(() => {
      if (stream.destroyed) {
        clearInterval(heartbeat)
        return
      }
      try {
        stream.write('{"type":"heartbeat"}\n')
      } catch {
        clearInterval(heartbeat)
      }
    }, EVENTS_HEARTBEAT_INTERVAL_MS)
    stream.on('close', () => clearInterval(heartbeat))

    response.setHeader('Cache-Control', 'no-store')

    const representation = new BasicRepresentation('', operation.target, 'application/x-ndjson')
    return new OkResponseDescription(representation.metadata, stream)
  }
}
