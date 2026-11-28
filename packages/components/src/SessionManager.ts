import {
  ACCESS_TOKEN_TYPE,
  ID_JAG_TOKEN_TYPE,
  createIdJagFetch,
  createLwsAuthFetch,
  requestIdJag,
} from '@elfpavlik/lws-auth'
import { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import {
  SAI_ADMIN_IMPERSONATION_SCOPE,
  SAI_IMPERSONATE_PARAM,
  createLwsFetch,
  discoverAuthorizationAgent,
  discoverLwsAuthorizationServerMetadata,
  fetchLwsAuthorizationServerMetadata,
} from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import type { JwkGenerator } from '@solid/community-server'

import { buildAccountLoginStorage } from './builders/accountLoginStorage.js'
import { CustomWebIdStore } from './CustomWebIdStore.js'
import { PodEndpointStore } from './PodEndpointStore.js'
import type { SparqlEndpointRecord } from './PodEndpointStore.js'
import { createSelfIssuedCredentialWithJwk } from './util/selfIssuedCredential.js'
import { agentId, registryId } from './util/uriTemplates.js'
import { isSaiUrl, isWithinBaseUrl, saiAudience } from './util/url.js'

let sharedEndpointStorePromise: Promise<PodEndpointStore> | undefined

export function getSharedEndpointStore(): Promise<PodEndpointStore> {
  if (sharedEndpointStorePromise === undefined) {
    sharedEndpointStorePromise = (async () => {
      const storage = (await buildAccountLoginStorage()) as any
      const webIdStore = new CustomWebIdStore(storage)
      await webIdStore.handle()
      const store = new PodEndpointStore(storage, webIdStore)
      await store.handle()
      return store
    })()
  }
  return sharedEndpointStorePromise
}

export class SessionManager {
  private endpointStore?: PodEndpointStore
  private readonly impersonationFetches = new Map<string, Promise<WhatwgFetch>>()
  private readonly storageFetches = new Map<string, Promise<WhatwgFetch>>()

  public constructor(
    private readonly baseUrl: string,
    private readonly jwkGenerator: JwkGenerator,
    private regOrigin: string,
    private readonly expiration: number,
    endpointStore?: PodEndpointStore
  ) {
    this.endpointStore = endpointStore
  }

  private async resolveEndpointStore(): Promise<PodEndpointStore | undefined> {
    if (this.endpointStore) {
      return this.endpointStore
    }
    try {
      return await getSharedEndpointStore()
    } catch {
      return undefined
    }
  }

  private async buildCredential(
    webid: string
  ): Promise<Awaited<ReturnType<typeof createSelfIssuedCredentialWithJwk>>> {
    return createSelfIssuedCredentialWithJwk({
      issuer: this.baseUrl,
      subject: webid,
      clientId: agentId(webid),
      jwkGenerator: this.jwkGenerator,
      lifetime: this.expiration * 60,
    })
  }

  public async storageFetch(webid: string, storage: string): Promise<WhatwgFetch> {
    const key = `${webid}\n${storage}`
    const cached = this.storageFetches.get(key)
    if (cached !== undefined) {
      return cached
    }
    const created = (async (): Promise<WhatwgFetch> => {
      const credential = await this.buildCredential(webid)
      return createLwsAuthFetch({ credential, storages: [storage] })
    })()
    this.storageFetches.set(key, created)
    created.catch(() => this.storageFetches.delete(key))
    return created
  }

  public async impersonationFetch(
    adminWebId: string,
    orgWebId: string,
    storage: string
  ): Promise<WhatwgFetch> {
    const key = `${adminWebId}\n${orgWebId}\n${storage}`
    const cached = this.impersonationFetches.get(key)
    if (cached !== undefined) {
      return cached
    }
    const created = (async (): Promise<WhatwgFetch> => {
      const credential = await this.buildCredential(adminWebId)
      const clientId = credential.clientId
      const organizationUas = await this.organizationUas(orgWebId)
      const ras = await discoverLwsAuthorizationServerMetadata(storage, fetch)
      const adminTokenEndpoint = await this.uasTokenEndpoint(this.baseUrl)
      const organizationTokenEndpoint = await this.uasTokenEndpoint(organizationUas)

      const idJag = await requestIdJag({
        uas: this.baseUrl,
        tokenEndpoint: adminTokenEndpoint,
        audience: organizationUas,
        resource: storage,
        subjectToken: await credential.getSubjectToken(),
        subjectTokenType: ACCESS_TOKEN_TYPE,
        clientId,
        dpopKeyPair: credential.dpopKeyPair,
      })
      const impersonated = await requestIdJag({
        uas: organizationUas,
        tokenEndpoint: organizationTokenEndpoint,
        audience: ras.issuer,
        resource: storage,
        scope: SAI_ADMIN_IMPERSONATION_SCOPE,
        subjectToken: idJag,
        subjectTokenType: ID_JAG_TOKEN_TYPE,
        clientId,
        dpopKeyPair: credential.dpopKeyPair,
        extraParameters: { [SAI_IMPERSONATE_PARAM]: orgWebId },
      })

      return createLwsFetch({
        storages: [storage],
        subjectToken: () => Promise.resolve(impersonated),
      })
    })()
    this.impersonationFetches.set(key, created)
    created.catch(() => this.impersonationFetches.delete(key))
    return created
  }

  private async uasTokenEndpoint(uas: string): Promise<string> {
    const metadata = await fetchLwsAuthorizationServerMetadata(uas, fetch)
    if (!metadata) {
      throw new Error(`cannot discover the token endpoint of ${uas}`)
    }
    return metadata.tokenEndpoint
  }

  private async organizationUas(orgWebId: string): Promise<string> {
    const agent = await discoverAuthorizationAgent(orgWebId, fetch).catch(() => undefined)
    return agent ? `${new URL(agent).origin}/` : this.baseUrl
  }

  public async getSession(webid: string, registrySetId?: string): Promise<AuthorizationAgent> {
    const credential = await this.buildCredential(webid)

    const registryPodUrl = registrySetId ?? registryId(webid)
    const store = await this.resolveEndpointStore()
    const records: Array<SparqlEndpointRecord> = store ? await store.findSparqlByWebId(webid) : []
    const sparqlEndpoints = new Map<string, string>(
      records.map((record) => [record.podUrl, record.endpoint])
    )
    const endpoint = sparqlEndpoints.get(registryPodUrl)
    if (!endpoint) {
      throw new Error(`no registry-pod SPARQL endpoint for ${webid} (${registryPodUrl})`)
    }

    const authorizationFetch = createIdJagFetch({ credential, audience: saiAudience })
    const lwsFetch = createLwsAuthFetch({
      credential,
      storages: [...sparqlEndpoints.keys(), registryPodUrl],
    })
    const sessionFetch: WhatwgFetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      return isSaiUrl(url) || isWithinBaseUrl(url, this.baseUrl)
        ? authorizationFetch(input, init)
        : lwsFetch(input, init)
    }

    return AuthorizationAgent.build(webid, agentId(webid), registryPodUrl, {
      fetch: sessionFetch,
      randomUUID: crypto.randomUUID.bind(crypto),
      sparqlEndpoint: endpoint,
      sparqlEndpoints,
    })
  }
}
