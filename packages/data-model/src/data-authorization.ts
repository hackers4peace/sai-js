import {
  INTEROP,
  frameNode,
  projectNode,
  required,
  withContext,
} from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

export type FramedDataAuthorization = {
  id?: string
  type?: Array<string>
  grantee?: string
  grantedBy?: string
  registeredShapeTree?: string
  scopeOfAuthorization?: string
  dataOwner?: string
  hasDataRegistration?: string
  satisfiesAccessNeed?: string
  inheritsFromAuthorization?: string
  accessMode: Array<string>
  hasDataInstance?: Array<string>
  hasInheritingAuthorization?: Array<string>
}

export type DataAuthorizationId = {
  id?: string
  type: Array<string>
}

export type DataAuthorizationData = DataAuthorizationId & {
  grantee: string
  grantedBy: string
  registeredShapeTree: string
  scopeOfAuthorization: string
  dataOwner?: string
  hasDataRegistration?: string
  satisfiesAccessNeed?: string
  inheritsFromAuthorization?: string
  accessMode: Array<string>
  hasDataInstance?: Array<string>
  hasInheritingAuthorization?: Array<string>
}

export type FinalDataAuthorizationData = DataAuthorizationData &
  Required<Pick<DataAuthorizationData, 'id'>>

export const DATA_AUTHORIZATION_TERMS = [
  'grantee',
  'grantedBy',
  'registeredShapeTree',
  'scopeOfAuthorization',
  'dataOwner',
  'hasDataRegistration',
  'satisfiesAccessNeed',
  'inheritsFromAuthorization',
  'accessMode',
  'hasDataInstance',
  'hasInheritingAuthorization',
] as const

function requiredTerm(node: Record<string, unknown>, key: string, strict: boolean): string {
  return strict ? required(node, key) : ((node[key] as string | undefined) ?? '')
}

export function fromFramedNode(framed: FramedDataAuthorization): DataAuthorizationData {
  const node = projectNode(framed, DATA_AUTHORIZATION_TERMS)
  const strict = node.type.includes(INTEROP.DataAuthorization)
  return {
    ...node,
    grantee: requiredTerm(node, 'grantee', strict),
    grantedBy: requiredTerm(node, 'grantedBy', strict),
    registeredShapeTree: requiredTerm(node, 'registeredShapeTree', strict),
    scopeOfAuthorization: requiredTerm(node, 'scopeOfAuthorization', strict),
  }
}

export async function fromJsonLd(doc: unknown, id: string): Promise<DataAuthorizationData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: DATA_AUTHORIZATION_TERMS,
  })) as unknown as FramedDataAuthorization
  return fromFramedNode(framed)
}

export function toJsonLd(data: FinalDataAuthorizationData): Record<string, unknown> {
  return withContext(dataModelContext, data)
}
