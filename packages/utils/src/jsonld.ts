import type { DatasetCore, Quad } from '@rdfjs/types'
import { Parser, Store } from 'n3'

import { isAuxiliaryResource } from './container.ts'
import { jsonld } from './jsonld-lib.ts'
import { localDocumentLoader } from './jsonld-parser.ts'
import { LDP, LWS } from './namespaces.ts'
import { withSpan } from './tracing/shared.ts'
import type { WhatwgFetch } from './whatwg-fetch.ts'
export { localDocumentLoader }

export type JsonLdContext = Record<string, unknown>

type FramedDocument = Record<string, unknown> & {
  '@graph'?: Array<Record<string, unknown>>
}

export const expandJsonLd = jsonld.expand as unknown as (
  doc: unknown,
  options: Record<string, unknown>
) => Promise<Array<unknown>>

const frameJsonLd = jsonld.frame as unknown as (
  doc: unknown,
  frame: unknown,
  options: Record<string, unknown>
) => Promise<FramedDocument>

function irisOf(value: unknown): Array<string> {
  return Array.isArray(value) ? value.filter((iri): iri is string => typeof iri === 'string') : []
}

export async function containedIrisJsonLd(id: string, fetch: WhatwgFetch): Promise<Array<string>> {
  const context: JsonLdContext = {
    contains: { '@id': LDP.contains, '@type': '@id', '@container': '@set' },
    lwsContains: { '@id': LWS.contains, '@type': '@id', '@container': '@set' },
  }
  const node = await frameDoc(await fetchJsonLd(id, fetch), context, id)
  return [...new Set([...irisOf(node.contains), ...irisOf(node.lwsContains)])].filter(
    (iri) => !isAuxiliaryResource(iri)
  )
}

const documentLoader = localDocumentLoader as any

export { documentLoader }

export function buildFrame(
  context: JsonLdContext,
  iri: string,
  overrides: Record<string, Record<string, unknown>> = {}
): Record<string, unknown> {
  const frame: Record<string, unknown> = {
    '@context': context,
    '@id': iri,
  }
  for (const [key, val] of Object.entries(context)) {
    if (key === 'id' || key === 'type' || key.startsWith('@')) {
      continue
    }
    if (typeof val === 'object' && val !== null && !isLanguageMapTerm(val)) {
      frame[key] = frameEntry(val, overrides[key])
    }
  }
  return frame
}

export function frameFor(
  context: JsonLdContext,
  iri: string | ReadonlyArray<string>,
  terms: ReadonlyArray<string>,
  overrides: Record<string, Record<string, unknown>> = {}
): Record<string, unknown> {
  const frame: Record<string, unknown> = {
    '@context': context,
    '@id': iri,
    '@explicit': true,
  }
  for (const term of terms) {
    if (term === 'id' || term === 'type' || term.startsWith('@')) {
      continue
    }
    const definition = context[term]
    if (definition === undefined) {
      throw new Error(`frame term ${term} is not defined in the context`)
    }
    if (isLanguageMapTerm(definition)) {
      throw new Error(`@explicit cannot frame the language-map term ${term}`)
    }
    frame[term] = frameEntry(definition, overrides[term])
  }
  return frame
}

function frameEntry(
  definition: unknown,
  override?: Record<string, unknown>
): Record<string, unknown> {
  const setArray =
    typeof definition === 'object' &&
    definition !== null &&
    alwaysArrayTerm(definition as Record<string, unknown>)
  return {
    '@embed': '@never',
    ...(setArray ? {} : { '@omitDefault': true }),
    ...override,
  }
}

function alwaysArrayTerm(definition: Record<string, unknown>): boolean {
  return (
    isSetContainer(definition) &&
    definition['@reverse'] === undefined &&
    definition['@type'] !== '@vocab'
  )
}

function isSetContainer(definition: unknown): boolean {
  const container = (definition as { '@container'?: string | Array<string> } | null)?.['@container']
  return Array.isArray(container) ? container.includes('@set') : container === '@set'
}

function isLanguageMapTerm(definition: unknown): boolean {
  const container = (definition as { '@container'?: string | Array<string> } | null)?.['@container']
  return Array.isArray(container) ? container.includes('@language') : container === '@language'
}

const ABSOLUTE_IRI = /^[A-Za-z][A-Za-z0-9+.-]*:/

export function assertAbsoluteIris(expanded: unknown, source: string): void {
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk)
      return
    }
    if (!value || typeof value !== 'object') {
      return
    }
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if ((key === '@id' || key === '@type') && typeof entry === 'string') {
        if (entry.startsWith('_:') || ABSOLUTE_IRI.test(entry)) {
          continue
        }
        throw new Error(`relative IRI ${entry} in ${source}`)
      }
      walk(entry)
    }
  }
  walk(expanded)
}

export async function frameDataset(
  dataset: DatasetCore,
  context: JsonLdContext,
  iri: string
): Promise<Record<string, unknown>> {
  const expanded = await jsonld.fromRDF(dataset)
  assertAbsoluteIris(expanded, `dataset ${iri}`)
  return frameDoc(expanded, context, iri)
}

function withoutContext(doc: Record<string, unknown>): Record<string, unknown> {
  const { '@context': _context, ...rest } = doc
  return rest
}

export async function frameDoc(
  doc: unknown,
  context: JsonLdContext,
  iri: string,
  overrides: Record<string, Record<string, unknown>> = {}
): Promise<Record<string, unknown>> {
  return runFrame(doc, buildFrame(context, iri, overrides), iri)
}

export async function frameMatches(
  doc: unknown,
  context: JsonLdContext,
  patterns: Record<string, unknown>,
  subject = 'frame selector'
): Promise<Array<Record<string, unknown>>> {
  const framed = await runFrame(
    doc,
    { '@context': context, '@explicit': true, ...patterns },
    subject,
    false
  )
  return graphNodes(framed).map(withoutContext)
}

export async function frameNodes(
  doc: unknown,
  context: JsonLdContext,
  iris: ReadonlyArray<string>,
  terms: ReadonlyArray<string>,
  overrides: Record<string, Record<string, unknown>> = {}
): Promise<Array<FramedNode>> {
  const subject = iris.join(' ')
  const framed = await runFrame(doc, frameFor(context, iris, terms, overrides), subject, false)
  return graphNodes(framed).map((node) => toFramedNode(node, context, terms, subject))
}

function graphNodes(framed: Record<string, unknown>): Array<Record<string, unknown>> {
  const graph = framed['@graph']
  if (Array.isArray(graph)) {
    return graph as Array<Record<string, unknown>>
  }
  return framed.id || framed['@id'] ? [framed] : []
}

async function runFrame(
  doc: unknown,
  frame: Record<string, unknown>,
  subject: string,
  requireMatch = true
): Promise<Record<string, unknown>> {
  return withSpan('sai-jsonld', 'frameDoc', async (span) => {
    span.setAttribute('sai.jsonld.uri', subject)
    const framed = await frameJsonLd(doc, frame, {
      documentLoader,
      compactToRelative: false,
    })
    if (requireMatch && !framed.id && !framed['@id']) {
      throw new Error(`Node ${subject} not found in framed output`)
    }
    if (span.isRecording()) {
      span.setAttribute('sai.jsonld.framed', JSON.stringify(withoutContext(framed)))
    }
    return framed
  })
}

export type FramedNode = {
  id: string
  '@id'?: string
  type?: Array<string>
} & Record<string, unknown>

export interface FrameNodeOptions {
  terms?: ReadonlyArray<string>
  overrides?: Record<string, Record<string, unknown>>
}

export async function frameNode(
  doc: unknown,
  context: JsonLdContext,
  iri: string,
  options: FrameNodeOptions = {}
): Promise<FramedNode> {
  const frame = options.terms
    ? frameFor(context, iri, options.terms, options.overrides)
    : buildFrame(context, iri, options.overrides)
  return toFramedNode(await runFrame(doc, frame, iri), context, options.terms, iri)
}

function toFramedNode(
  node: Record<string, unknown>,
  context: JsonLdContext,
  terms: ReadonlyArray<string> | undefined,
  subject: string
): FramedNode {
  const { '@context': _context, ...rest } = node
  const id = (rest.id ?? rest['@id']) as string | undefined
  if (!id) {
    throw new Error(`framed node ${subject} has no id`)
  }
  return withSetDefaults({ ...rest, id }, context, terms)
}

function withSetDefaults(
  node: FramedNode,
  context: JsonLdContext,
  terms?: ReadonlyArray<string>
): FramedNode {
  const out: FramedNode = { ...node }
  for (const term of terms ?? Object.keys(context)) {
    if (out[term] !== undefined || !isSetContainer(context[term])) {
      continue
    }
    out[term] = []
  }
  return out
}

export function projectNode<T extends object, K extends keyof T & string>(
  node: T,
  terms: ReadonlyArray<K>
): { id: string; type: Array<string> } & T {
  const source = node as Record<string, unknown>
  const out: Record<string, unknown> = {
    id: source.id,
    type: source.type ?? [],
  }
  for (const term of terms) {
    const value = source[term]
    if (value !== undefined && value !== null) {
      out[term] = value
    }
  }
  return out as { id: string; type: Array<string> } & T
}

export function opt(node: Record<string, unknown>, key: string): string | undefined {
  return framedValue(node[key])
}

export function required(node: Record<string, unknown>, key: string): string {
  const value = opt(node, key)
  if (value === undefined) {
    const id = (node.id ?? node['@id']) as string | undefined
    throw new Error(`node ${id} is missing required term ${key}`)
  }
  return value
}

export function strs(node: Record<string, unknown>, key: string): Array<string> {
  const value = node[key]
  if (value === undefined || value === null) {
    return []
  }
  return (Array.isArray(value) ? value : [value]).map((item) => framedValue(item) ?? '')
}

export type LanguageMap = Record<string, string> & { '@none'?: string }

export function pickLanguage(map: LanguageMap | undefined, preferred?: string): string | undefined {
  if (!map) {
    return undefined
  }
  if (preferred && typeof map[preferred] === 'string') {
    return map[preferred]
  }
  if (typeof map['@none'] === 'string') {
    return map['@none']
  }
  const first = Object.values(map)[0]
  return typeof first === 'string' ? first : undefined
}

export async function findNodeIdByType(
  doc: unknown,
  typeIri: string,
  base?: string
): Promise<string> {
  const options: any = { documentLoader, compactToRelative: false }
  if (base) {
    options.base = base
  }
  const framed = await frameJsonLd(doc, { '@type': typeIri }, options)
  const node = framed['@id'] ? framed : framed['@graph']?.[0]
  if (typeof node?.['@id'] !== 'string') {
    throw new Error(`no node of type ${typeIri} in document`)
  }
  return node['@id']
}

export async function documentValues(
  doc: unknown,
  iri: string,
  predicate: string
): Promise<Array<string>> {
  const expanded = await expandJsonLd(doc, { base: iri, documentLoader })
  const values = new Set<string>()
  const nodes: Array<any> = []
  const collectNodes = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(collectNodes)
      return
    }
    if (value && typeof value === 'object') {
      nodes.push(value)
      for (const nested of Object.values(value)) {
        collectNodes(nested)
      }
    }
  }
  collectNodes(expanded)
  for (const node of nodes) {
    const matches = node[predicate]
    if (Array.isArray(matches)) {
      for (const match of matches) {
        if (typeof match === 'string') {
          values.add(match)
        } else if (typeof match?.['@value'] === 'string') {
          values.add(match['@value'])
        } else if (typeof match?.['@id'] === 'string') {
          values.add(match['@id'])
        }
      }
    }
  }
  return [...values]
}

export async function toStore(doc: Record<string, unknown>, base?: string): Promise<Store> {
  const dataset = await jsonld.toRDF(doc, {
    base,
    documentLoader,
  })
  const store = new Store()
  for (const quad of dataset as unknown as Iterable<Quad>) {
    store.add(quad)
  }
  return store
}

export async function toNQuads(doc: Record<string, unknown>, base?: string): Promise<string> {
  return (await jsonld.toRDF(doc, {
    format: 'application/n-quads',
    base,
    documentLoader,
  })) as unknown as string
}

export class HttpStatusError extends Error {
  public readonly iri: string
  public readonly status: number

  public constructor(iri: string, status: number) {
    super(`failed to fetch ${iri}: ${status}`)
    this.name = 'HttpStatusError'
    this.iri = iri
    this.status = status
  }
}

const LWS_PROFILE = 'https://www.w3.org/ns/lws/v1'
const LWS_JSON_LD_ACCEPT = `application/ld+json; profile="${LWS_PROFILE}"`
const JSON_LD_ACCEPT = 'application/ld+json'

function isLwsContainerDocument(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return false
  }
  const record = doc as Record<string, unknown>
  const context = record['@context']
  const contexts = Array.isArray(context) ? context : [context]
  return (
    contexts.includes(LWS_PROFILE) && Array.isArray(record.items) && typeof record.id === 'string'
  )
}

async function fetchContainerRdf(iri: string, fetch: WhatwgFetch): Promise<unknown> {
  const response = await fetch(iri, { headers: { Accept: 'text/turtle' } })
  if (!response.ok) {
    throw new HttpStatusError(iri, response.status)
  }
  const store = new Store()
  store.addQuads(new Parser({ baseIRI: iri }).parse(await response.text()))
  return jsonld.fromRDF(store)
}

export async function fetchJsonLd(iri: string, fetch: WhatwgFetch): Promise<unknown> {
  return withSpan('sai-jsonld', 'fetchJsonLd', async (span) => {
    span.setAttribute('sai.jsonld.uri', iri)
    let response = await fetch(iri, {
      headers: { Accept: LWS_JSON_LD_ACCEPT },
    })
    if (response.status === 406 || response.status === 415) {
      response = await fetch(iri, { headers: { Accept: JSON_LD_ACCEPT } })
    }
    if (!response.ok) {
      throw new HttpStatusError(iri, response.status)
    }
    const base = response.url
    if (!base) {
      throw new Error(`fetch response for ${iri} has no url`)
    }
    let doc: unknown = await response.json()
    if (isLwsContainerDocument(doc)) {
      doc = await fetchContainerRdf(base, fetch)
    }
    if (span.isRecording()) {
      span.setAttribute('sai.jsonld.raw', JSON.stringify(doc))
    }
    const expanded = await expandJsonLd(doc, { base, documentLoader })
    assertAbsoluteIris(expanded, base)
    return expanded
  })
}

export function loader<T>(decode: (doc: unknown, id: string) => Promise<T>) {
  return async (id: string, fetch: WhatwgFetch): Promise<T> =>
    decode(await fetchJsonLd(id, fetch), id)
}

export async function expandedJsonLd(doc: Record<string, unknown>): Promise<Array<unknown>> {
  const expanded = await jsonld.expand(doc, { documentLoader })
  assertAbsoluteIris(expanded, 'write payload')
  return expanded
}

export async function putJsonLd(
  iri: string,
  fetch: WhatwgFetch,
  doc: Record<string, unknown>,
  headers?: Record<string, string>
): Promise<void> {
  await withSpan('sai-jsonld', 'putJsonLd', async (span) => {
    span.setAttribute('sai.jsonld.uri', iri)
    const expanded = await expandedJsonLd(doc)
    const body = JSON.stringify(expanded)
    if (span.isRecording()) {
      span.setAttribute('sai.jsonld.framed', JSON.stringify(withoutContext(doc)))
      span.setAttribute('sai.jsonld.expanded', body)
    }
    const response = await fetch(iri, {
      method: 'PUT',
      body,
      headers: { 'Content-Type': 'application/ld+json', ...headers },
    })
    if (!response.ok) {
      throw new Error(`failed to put ${iri}: ${response.status}`)
    }
  })
}

export function framedValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if (typeof obj['@value'] === 'string') {
      return obj['@value']
    }
    if (typeof obj.id === 'string') {
      return obj.id
    }
    if (typeof obj['@id'] === 'string') {
      return obj['@id']
    }
  }
  return undefined
}

export function withContext(
  context: JsonLdContext,
  node: Record<string, unknown>
): Record<string, unknown> {
  return {
    '@context': context,
    ...node,
  }
}
