import { frameNode, projectNode } from '@janeirodigital/interop-utils'

import type { AccessNeedData } from './access-need.ts'
import { dataModelContext } from './context.ts'

type FramedAccessNeedGroup = {
  id: string
  type?: Array<string>
  hasAccessNeed: Array<string>
}

const ACCESS_NEED_GROUP_TERMS = ['hasAccessNeed'] as const

export type AccessNeedGroupId = {
  id: string
  type: Array<string>
}

export type AccessNeedGroupData = AccessNeedGroupId & {
  hasAccessNeed: Array<string>
  accessNeeds: Array<AccessNeedData>
}

export async function fromJsonLd(doc: unknown, id: string): Promise<AccessNeedGroupData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: ACCESS_NEED_GROUP_TERMS,
  })) as unknown as FramedAccessNeedGroup
  const node = projectNode(framed, ACCESS_NEED_GROUP_TERMS)
  return {
    ...node,
    accessNeeds: [],
  }
}
