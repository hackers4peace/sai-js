import { LWS, ODRL } from '@janeirodigital/interop-utils'
import type { DatasetCore, Quad } from '@rdfjs/types'
import { NotFoundHttpError, arrayifyStream } from '@solid/community-server'
import type { PodStore, StorageLocationStrategy } from '@solid/community-server'
import type { AuthorizationManager } from '@solidlab/policy-engine'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'
import type { IBindings } from 'fetch-sparql-endpoint'
import { getLoggerFor } from 'global-logger-factory'

import type { PodEndpointStore } from './PodEndpointStore.js'
import { registryId } from './util/uriTemplates.js'

export class SaiAuthorizationManager implements AuthorizationManager {
  private fetcher: SparqlEndpointFetcher
  private readonly logger = getLoggerFor(this)

  public constructor(
    protected readonly storageStrategy: StorageLocationStrategy,
    private readonly podStore: PodStore,
    private readonly endpointStore: PodEndpointStore
  ) {
    this.fetcher = new SparqlEndpointFetcher()
  }

  public async getStorage(id: string): Promise<string> {
    const storage = await this.storageStrategy.getStorageIdentifier({ path: id })
    return storage.path
  }

  public getParent(_id: string): string | undefined {
    return undefined
  }

  private async resolveRegistryEndpoint(storageUrl: string): Promise<string | undefined> {
    const pod = await this.podStore.findByBaseUrl(storageUrl)
    if (!pod) {
      return undefined
    }
    const owner = (await this.podStore.getOwners(pod.id))?.[0]?.webId
    if (!owner) {
      return undefined
    }
    const record = await this.endpointStore.findSparqlByPodUrl(registryId(owner))
    return record?.endpoint
  }

  public async getAuthorizationData(id: string): Promise<DatasetCore | Array<Quad> | undefined> {
    let storage: { path: string }
    try {
      storage = await this.storageStrategy.getStorageIdentifier({ path: id })
    } catch {
      return undefined
    }
    const endpoint = await this.resolveRegistryEndpoint(storage.path)
    if (!endpoint) {
      return undefined
    }

    try {
      const bindingsStream = await this.fetcher.fetchBindings(
        endpoint,
        `
        SELECT DISTINCT ?g WHERE {
          GRAPH ?g {
            ?grant <${LWS.access}> ?policy .
            ?policy <${ODRL.permission}> ?permission .
            ?permission <${ODRL.target}> ?target .
            ?target <${LWS.storage}> <${storage.path}> .
          }
        }
      `
      )
      const results = await arrayifyStream<IBindings>(bindingsStream)
      const grants = results.map((b) => b.g.value)

      let data: Array<Quad> = []
      for (const grant of grants) {
        const grantsStream = await this.fetcher.fetchTriples(
          endpoint,
          `
            CONSTRUCT { ?s ?p ?o } WHERE {
              GRAPH <${grant}> { ?s ?p ?o }
            }
          `
        )
        const grantQuads = await arrayifyStream<Quad>(grantsStream)
        data = data.concat(grantQuads)
      }
      return data
    } catch (error) {
      if (NotFoundHttpError.isInstance(error)) {
        return
      }
      throw error
    }
  }
}
