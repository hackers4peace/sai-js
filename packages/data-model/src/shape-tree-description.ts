import { frameNode, projectNode } from '@janeirodigital/interop-utils'
import type { LanguageMap } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

type FramedShapeTreeDescription = {
  id: string
  type?: Array<string>
  label?: LanguageMap
  definition?: LanguageMap
}

export type ShapeTreeDescriptionId = {
  id: string
  type: Array<string>
}

export type ShapeTreeDescriptionData = ShapeTreeDescriptionId & {
  label: LanguageMap
  definition?: LanguageMap
}

const SHAPE_TREE_DESCRIPTION_TERMS = ['label', 'definition'] as const

export async function fromJsonLd(doc: unknown, id: string): Promise<ShapeTreeDescriptionData> {
  const framed = (await frameNode(
    doc,
    dataModelContext,
    id
  )) as unknown as FramedShapeTreeDescription
  const node = projectNode(framed, SHAPE_TREE_DESCRIPTION_TERMS)
  return {
    ...node,
    label: node.label ?? {},
  }
}
