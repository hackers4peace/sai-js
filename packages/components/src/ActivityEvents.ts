import type { PassThrough } from 'node:stream'

import type { ActivityData } from '@janeirodigital/interop-data-model'
import { WrappedSetMultiMap } from '@solid/community-server'

export type ActivityEvent = ActivityData & {
  status: 'pending' | 'done'
}

export class ActivityEvents {
  private readonly streams = new WrappedSetMultiMap<string, PassThrough>()

  public subscribe(webId: string, stream: PassThrough): void {
    this.streams.add(webId, stream)
  }

  public unsubscribe(webId: string, stream: PassThrough): void {
    this.streams.deleteEntry(webId, stream)
  }

  public emit(webId: string, line: string): void {
    const streams = this.streams.get(webId)
    if (!streams) {
      return
    }
    for (const stream of streams) {
      if (stream.destroyed) {
        continue
      }
      try {
        stream.write(`${line}\n`)
      } catch {
        continue
      }
    }
  }

  public onActivityAdded(webId: string, activity: ActivityEvent): void {
    this.emit(webId, JSON.stringify({ type: 'activity', activity }))
  }
}
