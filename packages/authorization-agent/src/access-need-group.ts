import { AccessNeedGroup } from '@janeirodigital/interop-data-model'
import type {
  AccessNeedGroupData,
  AccessNeedGroupDescriptionData,
} from '@janeirodigital/interop-data-model'
const loadAccessNeedGroup = loader(AccessNeedGroup.fromJsonLd)

import { fetchJsonLd, loader, parseJsonld } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

import { findInLanguage, loadDescriptions } from './access-description-set.ts'
import {
  accessNeed,
  reliableDescriptionLanguages as needReliableDescriptionLanguages,
} from './access-need.ts'

export async function accessNeedGroup(
  id: string,
  fetch: WhatwgFetch,
  descriptionLang?: string
): Promise<AccessNeedGroupData> {
  const group = await loadAccessNeedGroup(id, fetch)
  group.accessNeeds = await Promise.all(
    group.hasAccessNeed.map((needIri) => accessNeed(needIri, fetch, descriptionLang))
  )
  return group
}

export async function getDescription(
  group: AccessNeedGroupData,
  lang: string,
  fetch: WhatwgFetch
): Promise<AccessNeedGroupDescriptionData | undefined> {
  const doc = await fetchJsonLd(group.id, fetch)
  const dataset = await parseJsonld(JSON.stringify(doc), group.id)
  const descriptionSetIri = findInLanguage(dataset, lang)
  if (!descriptionSetIri) {
    return undefined
  }
  const descriptionSet = { id: descriptionSetIri }
  const { accessNeedGroupDescriptions } = await loadDescriptions(descriptionSet, fetch)
  return accessNeedGroupDescriptions.find(
    (description) => description.hasAccessNeedGroup === group.id
  )
}

export async function reliableDescriptionLanguages(
  group: AccessNeedGroupData,
  fetch: WhatwgFetch
): Promise<Set<string>> {
  let languages: Set<string> | null = null
  for (const need of group.accessNeeds) {
    const needLanguages = await needReliableDescriptionLanguages(need, fetch)
    if (!languages) {
      languages = needLanguages
    } else {
      const current: Set<string> = languages
      languages = new Set([...current].filter((lang) => needLanguages.has(lang)))
    }
  }
  return languages ?? new Set()
}
