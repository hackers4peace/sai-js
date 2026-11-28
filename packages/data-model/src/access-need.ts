import {
  CONTEXT,
  INTEROP,
  asAccessNecessityTerm,
  documentValues,
  frameNode,
  projectNode,
  required,
} from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

type FramedAccessNeed = {
  id: string
  type?: Array<string>
  registeredShapeTree?: string
  inheritsFromNeed?: string
  hasInheritingNeed: Array<string>
  accessMode: Array<string>
  required?: string
  hasDataInstance?: Array<string>
  hasDataRegistration?: string
}

const ACCESS_NEED_TERMS = [
  'registeredShapeTree',
  'inheritsFromNeed',
  'hasInheritingNeed',
  'accessMode',
  'required',
  'hasDataInstance',
  'hasDataRegistration',
] as const

export type AccessNeedId = {
  id: string
  type: Array<string>
}

export type AccessNeedData = AccessNeedId & {
  registeredShapeTree: string
  inheritsFromNeed?: string
  hasInheritingNeed: Array<string>
  accessMode: Array<string>
  required: boolean
  children: Array<AccessNeedData>
  descriptionLanguages: Array<string>
  hasDataInstance?: Array<string>
  hasDataRegistration?: string
}

export async function fromJsonLd(doc: unknown, id: string): Promise<AccessNeedData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: ACCESS_NEED_TERMS,
  })) as unknown as FramedAccessNeed
  const node = projectNode(framed, ACCESS_NEED_TERMS)
  return {
    ...node,
    registeredShapeTree: required(node, 'registeredShapeTree'),
    required: asAccessNecessityTerm(required(node, 'required')) === CONTEXT.AccessRequired,
    children: [],
    descriptionLanguages: await documentValues(doc, id, INTEROP.usesLanguage),
  }
}
