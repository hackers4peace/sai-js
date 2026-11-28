import { AccessNeed, ShapeTree } from '@janeirodigital/interop-data-model'
import type { AccessNeedData, AccessNeedDescriptionData } from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)
const loadAccessNeed = loader(AccessNeed.fromJsonLd)

import { fetchJsonLd, loader, parseJsonld } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

import { findInLanguage, loadDescriptions } from './access-description-set.ts'

export async function accessNeed(
  id: string,
  fetch: WhatwgFetch,
  descriptionLang?: string
): Promise<AccessNeedData> {
  const need = await loadAccessNeed(id, fetch)
  if (need.hasInheritingNeed.length) {
    need.children = await Promise.all(
      need.hasInheritingNeed.map((childIri) => accessNeed(childIri, fetch, descriptionLang))
    )
  }
  return need
}

export async function getDescription(
  need: AccessNeedData,
  lang: string,
  fetch: WhatwgFetch
): Promise<AccessNeedDescriptionData | undefined> {
  const doc = await fetchJsonLd(need.id, fetch)
  const dataset = await parseJsonld(JSON.stringify(doc), need.id)
  const descriptionSetIri = findInLanguage(dataset, lang)
  if (!descriptionSetIri) {
    return undefined
  }
  const descriptionSet = { id: descriptionSetIri }
  const { accessNeedDescriptions } = await loadDescriptions(descriptionSet, fetch)
  return accessNeedDescriptions.find((description) => description.hasAccessNeed === need.id)
}

export async function reliableDescriptionLanguages(
  need: AccessNeedData,
  fetch: WhatwgFetch
): Promise<Set<string>> {
  const shapeTree = await loadShapeTree(need.registeredShapeTree, fetch)
  const shapeTreeLanguages = new Set(shapeTree.descriptionLanguages)
  return new Set(need.descriptionLanguages.filter((lang) => shapeTreeLanguages.has(lang)))
}
