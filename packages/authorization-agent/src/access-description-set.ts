import { AccessNeedDescription, AccessNeedGroupDescription } from '@hackers4peace/sai-data-model'
import type {
  AccessNeedDescriptionData,
  AccessNeedGroupDescriptionData,
} from '@hackers4peace/sai-data-model'
const loadAccessNeedDescription = loader(AccessNeedDescription.fromJsonLd)
const loadAccessNeedGroupDescription = loader(AccessNeedGroupDescription.fromJsonLd)

import {
  INTEROP,
  XSD,
  fetchJsonLd,
  getAllMatchingQuads,
  getOneMatchingQuad,
  loader,
  parseJsonld,
} from '@hackers4peace/sai-utils'
import type { WhatwgFetch } from '@hackers4peace/sai-utils'
import type { DatasetCore } from '@rdfjs/types'
import { DataFactory } from 'n3'

function descriptionIrisInSet(dataset: DatasetCore, setIri: string): Array<string> {
  return getAllMatchingQuads(
    dataset,
    undefined,
    INTEROP.terms.inAccessDescriptionSet,
    DataFactory.namedNode(setIri)
  ).map((quad) => quad.subject.value)
}

export function forAccessNeed(dataset: DatasetCore, setIri: string): Array<string> {
  return descriptionIrisInSet(dataset, setIri).filter(
    (iri) => dataset.match(DataFactory.namedNode(iri), INTEROP.terms.hasAccessNeed).size > 0
  )
}

export function forAccessNeedGroup(dataset: DatasetCore, setIri: string): Array<string> {
  return descriptionIrisInSet(dataset, setIri).filter(
    (iri) => dataset.match(DataFactory.namedNode(iri), INTEROP.terms.hasAccessNeedGroup).size > 0
  )
}

export function findInLanguage(dataset: DatasetCore, descriptionLang: string): string | undefined {
  return getOneMatchingQuad(
    dataset,
    undefined,
    INTEROP.terms.usesLanguage,
    DataFactory.literal(descriptionLang, XSD.terms.language)
  )?.subject.value
}

export async function loadDescriptions(
  set: { id: string },
  fetch: WhatwgFetch
): Promise<{
  accessNeedDescriptions: Array<AccessNeedDescriptionData>
  accessNeedGroupDescriptions: Array<AccessNeedGroupDescriptionData>
}> {
  const doc = await fetchJsonLd(set.id, fetch)
  const dataset = await parseJsonld(JSON.stringify(doc), set.id)
  const [accessNeedDescriptions, accessNeedGroupDescriptions] = await Promise.all([
    Promise.all(forAccessNeed(dataset, set.id).map((iri) => loadAccessNeedDescription(iri, fetch))),
    Promise.all(
      forAccessNeedGroup(dataset, set.id).map((iri) => loadAccessNeedGroupDescription(iri, fetch))
    ),
  ])
  return { accessNeedDescriptions, accessNeedGroupDescriptions }
}
