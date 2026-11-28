import { jsonld } from '@janeirodigital/interop-utils'
import {
  BadRequestHttpError,
  BasicRepresentation,
  ForbiddenHttpError,
  InternalServerError,
  MethodNotAllowedHttpError,
  OkResponseDescription,
  OperationHttpHandler,
  UnsupportedMediaTypeHttpError,
  arrayifyStream,
  readableToString,
} from '@solid/community-server'
import type {
  CredentialsExtractor,
  OperationHttpHandlerInput,
  ResponseDescription,
} from '@solid/community-server'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'
import type { IBindings, IUpdateTypes } from 'fetch-sparql-endpoint'
import { getLoggerFor } from 'global-logger-factory'

import type { CustomWebIdStore } from './CustomWebIdStore.js'
import type { PodEndpointStore } from './PodEndpointStore.js'
import { orgWebIdFromPath, requireOrgAdmin } from './services/adminGate.js'
import type { SessionManager } from './SessionManager'
import { registryId } from './util/uriTemplates.js'

const SPARQL_QUERY_MEDIA_TYPE = 'application/sparql-query'

export function podFromRequestUrl(requestUrl: string | undefined): string | undefined {
  if (!requestUrl) {
    return undefined
  }
  return new URL(requestUrl, 'http://dummy-base.example').searchParams.get('pod') ?? undefined
}

function termToJson(term: IBindings[string]): Record<string, unknown> {
  switch (term.termType) {
    case 'NamedNode':
      return { type: 'uri', value: term.value }
    case 'BlankNode':
      return { type: 'bnode', value: term.value }
    case 'Literal': {
      if (term.language) {
        return { type: 'literal', value: term.value, 'xml:lang': term.language }
      }
      const literal: Record<string, unknown> = { type: 'literal', value: term.value }
      if (term.datatype.value !== 'http://www.w3.org/2001/XMLSchema#string') {
        literal.datatype = term.datatype.value
      }
      return literal
    }
    default:
      return { type: 'literal', value: term.value }
  }
}

export class AdminSparqlHandler extends OperationHttpHandler {
  protected readonly logger = getLoggerFor(this)

  private readonly fetcher = new SparqlEndpointFetcher()

  public constructor(
    private readonly credentialsExtractor: CredentialsExtractor,
    private readonly sessionManager: SessionManager,
    private readonly endpointStore: PodEndpointStore,
    private readonly webIdStore: CustomWebIdStore
  ) {
    super()
  }

  private async resolveEndpoint(orgWebId: string, podUrl?: string): Promise<string> {
    if (podUrl) {
      const record = await this.endpointStore.findSparqlByPodUrl(podUrl)
      const orgAccountId = await this.webIdStore.findAccount(orgWebId)
      if (!record || !orgAccountId || record.accountId !== orgAccountId) {
        throw new ForbiddenHttpError(`pod ${podUrl} is not owned by ${orgWebId}`)
      }
      return record.endpoint
    }
    const record = await this.endpointStore.findSparqlByPodUrl(registryId(orgWebId))
    if (!record) {
      throw new InternalServerError(`no registry-pod SPARQL endpoint for ${orgWebId}`)
    }
    return record.endpoint
  }

  public async handle({
    operation,
    request,
  }: OperationHttpHandlerInput): Promise<ResponseDescription> {
    if (operation.method !== 'QUERY') {
      throw new MethodNotAllowedHttpError(['QUERY'])
    }

    const orgWebId = orgWebIdFromPath(operation.target.path)
    await requireOrgAdmin(this.sessionManager, this.credentialsExtractor, request, orgWebId)
    const endpoint = await this.resolveEndpoint(orgWebId, podFromRequestUrl(request.url))

    if (operation.body.metadata.contentType !== SPARQL_QUERY_MEDIA_TYPE) {
      throw new UnsupportedMediaTypeHttpError(`expected content type ${SPARQL_QUERY_MEDIA_TYPE}`)
    }
    const query = await readableToString(operation.body.data)
    if (!query.trim()) {
      throw new BadRequestHttpError('empty query')
    }

    let updateTypes: 'UNKNOWN' | IUpdateTypes
    try {
      updateTypes = this.fetcher.getUpdateTypes(query)
    } catch {
      throw new BadRequestHttpError('invalid SPARQL query')
    }
    if (updateTypes !== 'UNKNOWN') {
      throw new BadRequestHttpError('this endpoint only accepts queries, not updates')
    }

    let queryType: 'SELECT' | 'ASK' | 'CONSTRUCT' | 'UNKNOWN'
    try {
      queryType = this.fetcher.getQueryType(query)
    } catch {
      throw new BadRequestHttpError('invalid SPARQL query')
    }

    let payload: string
    let mediaType: string
    switch (queryType) {
      case 'SELECT': {
        const bindingsStream = await this.fetcher.fetchBindings(endpoint, query)
        const bindings = await arrayifyStream<IBindings>(bindingsStream)
        payload = JSON.stringify({
          head: { vars: [...new Set(bindings.flatMap((binding) => Object.keys(binding)))] },
          results: {
            bindings: bindings.map((binding) =>
              Object.fromEntries(
                Object.entries(binding).map(([name, term]) => [name, termToJson(term)])
              )
            ),
          },
        })
        mediaType = 'application/sparql-results+json'
        break
      }
      case 'ASK': {
        const boolean = await this.fetcher.fetchAsk(endpoint, query)
        payload = JSON.stringify({ head: {}, boolean })
        mediaType = 'application/sparql-results+json'
        break
      }
      case 'CONSTRUCT': {
        const triplesStream = await this.fetcher.fetchTriples(endpoint, query)
        const quads = await arrayifyStream<unknown>(triplesStream)
        payload = JSON.stringify(await jsonld.fromRDF(quads))
        mediaType = 'application/ld+json'
        break
      }
      default:
        throw new BadRequestHttpError('unsupported query form')
    }

    const representation = new BasicRepresentation(payload, operation.target, mediaType)
    return new OkResponseDescription(representation.metadata, representation.data)
  }
}
