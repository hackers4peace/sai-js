import { frameNode, projectNode, required } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'
export type NeedBasedAccessRequestGroup = {
  id: string
  type: Array<string>
  hasAccessNeed: Array<unknown>
}

export interface NeedBasedAccessRequestData {
  id: string
  type: Array<string>
  grantee: string
  grantedBy: string
  dataOwner: string
  hasAccessNeedGroup: NeedBasedAccessRequestGroup
}

type FramedAccessNeedGroup = {
  id: string
  type?: Array<string>
  hasAccessNeed: Array<unknown>
}

type FramedAccessRequest = {
  id: string
  type?: Array<string>
  grantee?: string
  grantedBy?: string
  dataOwner?: string
  hasAccessNeedGroup?: FramedAccessNeedGroup | null
}

const NEED_BASED_ACCESS_REQUEST_TERMS = [
  'grantee',
  'grantedBy',
  'dataOwner',
  'hasAccessNeedGroup',
] as const

const ACCESS_NEED_GROUP_TERMS = ['type', 'hasAccessNeed'] as const

function framedGroup(value: unknown, id: string): NeedBasedAccessRequestGroup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`access request ${id} has no embedded access need group`)
  }
  const node = projectNode(value as FramedAccessNeedGroup, ACCESS_NEED_GROUP_TERMS)
  if (node.hasAccessNeed.length === 0) {
    throw new Error(`access request ${id} has an access need group without access needs`)
  }
  return node
}

export async function fromJsonLd(doc: unknown, id: string): Promise<NeedBasedAccessRequestData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: NEED_BASED_ACCESS_REQUEST_TERMS,
    overrides: {
      hasAccessNeedGroup: {
        '@embed': '@always',
        hasAccessNeed: {
          '@embed': '@always',
          hasInheritingNeed: { '@embed': '@always' },
        },
      },
    },
  })) as unknown as FramedAccessRequest
  const node = projectNode(framed, NEED_BASED_ACCESS_REQUEST_TERMS)
  return {
    ...node,
    grantee: required(node, 'grantee'),
    grantedBy: required(node, 'grantedBy'),
    dataOwner: required(node, 'dataOwner'),
    hasAccessNeedGroup: framedGroup(node.hasAccessNeedGroup, id),
  }
}
