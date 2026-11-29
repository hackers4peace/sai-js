import {
  AS,
  RDF,
  getNotificationChannel,
  getOneMatchingQuad,
  toStore,
} from '@hackers4peace/sai-utils'

/**
 * Follows the Solid notification stream of a resource. The channel is
 * discovered from the resource's `Link` header; Web Push is not supported.
 *
 * `subscribeToResource` dispatches a `notification` CustomEvent per update with
 * `detail.type` (the RDF type) and `detail.object` (the ActivityStreams object).
 */
export class NotificationStream extends EventTarget {
  private streamMap = new Map<string, Response>()

  private authnFetch: typeof fetch

  constructor(authnFetch: typeof fetch) {
    super()
    this.authnFetch = authnFetch
  }

  private async handleStream(resourceId: string, receiveFrom: string): Promise<void> {
    const response = await this.authnFetch(receiveFrom)
    if (!response.ok) {
      console.log('failed connecting to notification stream:', receiveFrom, response.status)
      return
    }
    if (!response.body) {
      console.log('missing body of notification stream:', receiveFrom)
      return
    }
    this.streamMap.set(resourceId, response)
    void this.consumeStream(response.body).catch((error: unknown) => {
      console.error('notification stream failed:', receiveFrom, error)
    })
  }

  private async consumeStream(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let initialDiscarded = false
    try {
      while (body.locked) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        buffer += decoder.decode(value, { stream: true })
        while (true) {
          const newlineIndex = buffer.indexOf('\n')
          if (newlineIndex < 0) {
            break
          }
          const line = buffer.slice(0, newlineIndex).trim()
          buffer = buffer.slice(newlineIndex + 1)
          if (!line) {
            continue
          }
          if (!initialDiscarded) {
            initialDiscarded = true
            continue
          }
          const dataset = await toStore(JSON.parse(line) as Record<string, unknown>)
          this.dispatchEvent(
            new CustomEvent('notification', {
              detail: {
                type: getOneMatchingQuad(dataset, undefined, RDF.terms.type)!.object.value,
                object: getOneMatchingQuad(dataset, undefined, AS.terms.object)!.object.value,
              },
            })
          )
        }
      }
    } finally {
      reader.releaseLock()
      await body.cancel()
    }
  }

  public async subscribeToResource(resourceId: string): Promise<void> {
    if (this.streamMap.has(resourceId)) {
      return
    }
    const headResponse = await this.authnFetch(resourceId)
    const linkHeader = headResponse.headers.get('link')
    const receiveFrom = linkHeader ? getNotificationChannel(linkHeader) : undefined
    if (!receiveFrom) {
      console.log('Failed to discover notification chanel for:', resourceId)
      return
    }
    await this.handleStream(resourceId, receiveFrom)
  }
}
