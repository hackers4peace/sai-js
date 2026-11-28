import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import { localSparqlTransport, presentGraphs } from '@janeirodigital/interop-authorization-agent'
import type { SocialAgentRegistrationData } from '@janeirodigital/interop-data-model'
import { INTEROP, documentValues, fetchJsonLd, toNQuads } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import { arrayifyStream } from '@solid/community-server'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'
import type { IBindings } from 'fetch-sparql-endpoint'
import { DataFactory, Parser, Writer } from 'n3'
import type { Quad } from 'n3'

const fetcher = new SparqlEndpointFetcher()

export async function toGraphBlocks(nquads: string): Promise<string> {
  const quads = new Parser({ format: 'N-Quads' }).parse(nquads)
  const byGraph = new Map<string, Array<Quad>>()
  for (const quad of quads) {
    const graph = quad.graph.termType === 'DefaultGraph' ? '' : quad.graph.value
    const bucket = byGraph.get(graph)
    if (bucket) {
      bucket.push(quad)
    } else {
      byGraph.set(graph, [quad])
    }
  }
  const blocks: Array<string> = []
  for (const [graph, graphQuads] of byGraph) {
    const triples = await new Promise<string>((resolve, reject) => {
      const writer = new Writer({ format: 'N-Triples' })
      writer.addQuads(
        graphQuads.map((quad) => DataFactory.quad(quad.subject, quad.predicate, quad.object))
      )
      writer.end((error, result) => (error ? reject(error) : resolve(result ?? '')))
    })
    blocks.push(graph ? `GRAPH <${graph}> {\n${triples}}` : triples)
  }
  return blocks.join('\n')
}

async function fetchDoc(iri: string, fetch: WhatwgFetch): Promise<unknown> {
  return fetchJsonLd(iri, fetch)
}

export async function updateReciprocalMirror(
  saiSession: AuthorizationAgent,
  registration: SocialAgentRegistrationData,
  sparqlEndpoint: string
): Promise<void> {
  const reciprocalIri = registration.reciprocalRegistration
  if (!reciprocalIri) {
    throw new Error(`registration ${registration.id} has no reciprocal`)
  }

  const reciprocalDoc = await fetchDoc(reciprocalIri, saiSession.fetch)

  const grantIris = await documentValues(reciprocalDoc, reciprocalIri, INTEROP.hasDataGrant)

  const mirroredGrantIris = await mirroredGrants(sparqlEndpoint, reciprocalIri)
  const mirroredGrantSet = new Set(mirroredGrantIris)

  const grantIrisSet = new Set(grantIris)

  const stillLinked = [...mirroredGrantSet].filter((iri) => grantIrisSet.has(iri))
  if (stillLinked.length > 0) {
    const present = await presentGraphs(localSparqlTransport(sparqlEndpoint), stillLinked)
    for (const iri of stillLinked) {
      if (!present.has(iri)) {
        mirroredGrantSet.delete(iri)
      }
    }
  }

  const toInsert = [...grantIrisSet.difference(mirroredGrantSet)]
  const staleGraphs = [...mirroredGrantSet.difference(grantIrisSet)]

  const grantDocs = new Map<string, unknown>()
  for (const grantIri of toInsert) {
    grantDocs.set(grantIri, await fetchDoc(grantIri, saiSession.fetch))
  }

  if (toInsert.length === 0 && staleGraphs.length === 0) {
    const registrationPresent = (
      await presentGraphs(localSparqlTransport(sparqlEndpoint), [reciprocalIri])
    ).has(reciprocalIri)
    if (registrationPresent) {
      return
    }
  }

  const drops = [reciprocalIri, ...staleGraphs]
    .flatMap((iri) => [iri, `meta:${iri}`])
    .map((iri) => `DROP SILENT GRAPH <${iri}>;`)
    .join('\n')

  const inserts: Array<string> = []
  for (const [graphIri, doc] of [[reciprocalIri, reciprocalDoc], ...grantDocs.entries()] as Array<
    [string, unknown]
  >) {
    inserts.push(await toGraphBlocks(await toNQuads({ '@id': graphIri, '@graph': doc })))
  }

  await fetcher.fetchUpdate(sparqlEndpoint, `${drops}\nINSERT DATA {\n${inserts.join('\n')}\n}`)
}

export async function mirroredGrants(
  sparqlEndpoint: string,
  reciprocalIri: string
): Promise<Array<string>> {
  const bindingsStream = await fetcher.fetchBindings(
    sparqlEndpoint,
    `SELECT DISTINCT ?grant WHERE {
  { GRAPH <${reciprocalIri}> { <${reciprocalIri}> <${INTEROP.hasDataGrant}> ?grant . } }
  UNION
  { GRAPH <meta:${reciprocalIri}> { <${reciprocalIri}> <${INTEROP.hasDataGrant}> ?grant . } }
}`
  )
  const bindings = await arrayifyStream<IBindings>(bindingsStream)
  return bindings.map((binding) => binding.grant.value)
}

export async function deleteReciprocalMirror(
  registration: SocialAgentRegistrationData,
  sparqlEndpoint: string
): Promise<void> {
  const reciprocalIri = registration.reciprocalRegistration
  if (!reciprocalIri) {
    return
  }

  const grantIris = await mirroredGrants(sparqlEndpoint, reciprocalIri)
  const drops = [reciprocalIri, ...grantIris]
    .flatMap((iri) => [iri, `meta:${iri}`])
    .map((iri) => `DROP SILENT GRAPH <${iri}>;`)
    .join('\n')
  await fetcher.fetchUpdate(sparqlEndpoint, drops)
}
