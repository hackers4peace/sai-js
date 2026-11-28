import { frameNode, projectNode } from '@janeirodigital/interop-utils'
import type { LanguageMap } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

type FramedWebIdProfile = {
  id: string
  type?: Array<string>
  label?: LanguageMap
  oidcIssuer?: string
}

export type WebIdProfileId = {
  id: string
  type: Array<string>
}

export type WebIdProfileData = WebIdProfileId & {
  label?: LanguageMap
  oidcIssuer?: string
}

const WEB_ID_PROFILE_TERMS = ['label', 'oidcIssuer'] as const

export async function fromJsonLd(doc: unknown, id: string): Promise<WebIdProfileData> {
  const framed = (await frameNode(doc, dataModelContext, id)) as unknown as FramedWebIdProfile
  return projectNode(framed, WEB_ID_PROFILE_TERMS)
}
