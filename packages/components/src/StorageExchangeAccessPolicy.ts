import { INTEROP, LWS, ODRL, RDF, discoverAuthorizationAgent } from '@janeirodigital/interop-utils'
import { SpanStatusCode } from '@opentelemetry/api'
import type { PodStore, StorageLocationStrategy } from '@solid/community-server'
import { LwsExchangeAccessDeniedError, LwsTokenExchangePolicy } from '@solid/community-server'
import type { LwsTokenExchangePolicyInput } from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'
import { DataFactory, Store } from 'n3'

import type { SaiAuthorizationManager } from './SaiAuthorizationManager.js'
import { sharedTracer } from './tracing/otel-state.js'

// oxlint-disable-next-line typescript/unbound-method -- n3's DataFactory methods never read `this`
const { namedNode } = DataFactory

export type AuthorizationAgentDiscovery = (webId: string) => Promise<string | undefined>

export class StorageExchangeAccessPolicy extends LwsTokenExchangePolicy {
  private readonly logger = getLoggerFor(this)
  private readonly agents = new Map<string, Promise<string | undefined>>()

  public constructor(
    private readonly podStore: PodStore,
    private readonly storageStrategy: StorageLocationStrategy,
    private readonly manager: SaiAuthorizationManager
  ) {
    super()
  }

  protected async discoverAgent(webId: string): Promise<string | undefined> {
    return discoverAuthorizationAgent(webId, fetch)
  }

  public async determineScope(
    input: LwsTokenExchangePolicyInput
  ): Promise<Array<string> | undefined> {
    const span = sharedTracer('sai-lws').startSpan('sai.lws.exchange-scope')
    span.setAttributes({
      'sai.lws.resource': input.resource,
      'sai.lws.subject_id': input.subject,
      'sai.lws.client_id': input.client,
      'sai.lws.subject_issuer': input.issuer,
    })
    try {
      let storage: string
      try {
        storage = (await this.storageStrategy.getStorageIdentifier({ path: input.resource })).path
      } catch {
        throw new LwsExchangeAccessDeniedError(`${input.resource} is not a storage.`)
      }
      span.setAttribute('sai.lws.storage', storage)

      if (await this.isOwner(storage, input.subject, input.client)) {
        span.setAttribute('sai.lws.scope', 'owner')
        return ['owner']
      }
      if (await this.isAdmin(input.resource, input.subject, input.client)) {
        span.setAttribute('sai.lws.scope', 'admin')
        return ['admin']
      }
      throw new LwsExchangeAccessDeniedError(
        `No access claim, owner, or admin authority for ${input.resource}.`
      )
    } catch (error: unknown) {
      span.setAttribute('sai.lws.denied', true)
      span.setAttribute('sai.lws.denied_reason', (error as Error).message)
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message })
      throw error
    } finally {
      span.end()
    }
  }

  private async isOwner(storage: string, subject: string, client: string): Promise<boolean> {
    const pod = await this.podStore.findByBaseUrl(storage)
    if (!pod) {
      return false
    }
    const owners = await this.podStore.getOwners(pod.id)
    if (!owners.some((owner) => owner.webId === subject)) {
      return false
    }
    return (await this.agentOf(subject)) === client
  }

  private async isAdmin(storage: string, subject: string, client: string): Promise<boolean> {
    if ((await this.agentOf(subject)) !== client) {
      return false
    }
    let data: Awaited<ReturnType<SaiAuthorizationManager['getAuthorizationData']>>
    try {
      data = await this.manager.getAuthorizationData(storage)
    } catch (error: unknown) {
      this.logger.warn(`could not read admin grants for ${storage}: ${(error as Error).message}`)
      return false
    }
    if (!data) {
      return false
    }
    const store = new Store(Array.isArray(data) ? data : [...data])
    const assignee = namedNode(subject)
    for (const grant of store.getSubjects(
      namedNode(RDF.type),
      namedNode(INTEROP.AdminGrant),
      null
    )) {
      if (
        store.countQuads(
          grant,
          namedNode(INTEROP.scopeOfAdminGrant),
          namedNode(INTEROP.DataRegistry),
          null
        ) === 0
      ) {
        continue
      }
      for (const policy of store.getObjects(grant, namedNode(LWS.access), null)) {
        for (const permission of store.getObjects(policy, namedNode(ODRL.permission), null)) {
          if (store.countQuads(permission, namedNode(ODRL.assignee), assignee, null) > 0) {
            return true
          }
        }
      }
    }
    return false
  }

  private agentOf(subject: string): Promise<string | undefined> {
    const cached = this.agents.get(subject)
    if (cached !== undefined) {
      return cached
    }
    const discovery = this.discoverAgent(subject).catch((error: unknown) => {
      this.logger.warn(`UAS discovery failed for ${subject}: ${(error as Error).message}`)
      return undefined
    })
    this.agents.set(subject, discovery)
    return discovery
  }
}
