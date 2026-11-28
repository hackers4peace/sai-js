import { SHAPETREES, fetchJsonLd, frameNode, opt, strs } from '@janeirodigital/interop-utils'
import type { FramedNode, JsonLdContext, WhatwgFetch } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'
import type { DataRegistrationData } from './data-registration.ts'
import type { ShapeTreeData } from './shape-tree.ts'

export type ChildInfo = {
  shapeTree: {
    id: string
    label: string
  }
  count: number
}

export type DataInstanceData = {
  id: string
  partOf?: string
  shapeTreeIri?: string
  label?: string
  isBlob: boolean
  children: Array<ChildInfo>
  dataRegistration?: DataRegistrationData
}

export function isBlob(shapeTree: ShapeTreeData): boolean {
  return shapeTree.expectsType === SHAPETREES.NonRDFResource
}

function dataInstanceContext(shapeTree: ShapeTreeData): JsonLdContext {
  const context: JsonLdContext = { ...dataModelContext }
  if (shapeTree.describesInstance) {
    context.label = { '@id': shapeTree.describesInstance }
  } else {
    delete context.label
  }
  context.fileName = { '@id': 'http://www.semanticdesktop.org/ontologies/2007/03/22/nfo#fileName' }
  shapeTree.references.forEach((reference) => {
    context[reference.viaPredicate.value] = {
      '@id': reference.viaPredicate.value,
      '@type': '@id',
      '@container': '@set',
    }
  })
  return context
}

export async function frameDataInstanceFromDoc(
  doc: unknown,
  id: string,
  shapeTree: ShapeTreeData
): Promise<FramedNode> {
  return frameNode(doc, dataInstanceContext(shapeTree), id)
}

export async function frameDataInstance(
  id: string,
  fetch: WhatwgFetch,
  shapeTree: ShapeTreeData,
  docIri?: string
): Promise<FramedNode> {
  return frameDataInstanceFromDoc(await fetchJsonLd(docIri ?? id, fetch), id, shapeTree)
}

export function labelFromNode(node: Record<string, unknown>): string | undefined {
  return opt(node, 'label') ?? opt(node, 'fileName')
}

export function childIris(
  node: Record<string, unknown>,
  shapeTree: ShapeTreeData,
  childShapeTree: string
): Array<string> {
  const reference = shapeTree.references.find((ref) => ref.shapeTree === childShapeTree)
  if (!reference) {
    throw new Error(`shape tree ${shapeTree.id} does not reference ${childShapeTree}`)
  }
  return strs(node, reference.viaPredicate.value)
}
