import {
  SHAPETREES,
  documentValues,
  fetchJsonLd,
  frameMatches,
  frameNode,
  framedValue,
  projectNode,
  strs,
  withContext,
} from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import type { NamedNode } from '@rdfjs/types'
import { DataFactory } from 'n3'

import { dataModelContext } from './context.ts'
import type { ShapeTreeDescriptionData } from './index.ts'
import { fromJsonLd as shapeTreeDescriptionFromJsonLd } from './shape-tree-description.ts'

export interface ShapeTreeReference {
  shapeTree: string
  viaPredicate: NamedNode
}

type FramedShapeTreeReference = {
  id?: string
  hasShapeTree?: string
  viaPredicate?: string
}

type FramedShapeTree = {
  id: string
  type?: Array<string>
  shape?: string
  describesInstance?: string
  expectsType?: string
  references: Array<FramedShapeTreeReference>
}

const SHAPE_TREE_TERMS = ['shape', 'describesInstance', 'expectsType'] as const
const SHAPE_TREE_FRAME_TERMS = [...SHAPE_TREE_TERMS, 'references'] as const

export type ShapeTreeId = {
  id: string
  type: Array<string>
}

export type ShapeTreeData = ShapeTreeId & {
  shape?: string
  describesInstance?: string
  expectsType?: string
  descriptionLanguages: Array<string>
  references: Array<ShapeTreeReference>
}

function referenceNodes(
  references: ReadonlyArray<FramedShapeTreeReference> | undefined,
  treeId: string
): Array<ShapeTreeReference> {
  const seen = new Set<string>()
  const pairs: Array<ShapeTreeReference> = []
  for (const reference of references ?? []) {
    if (
      typeof reference !== 'object' ||
      reference === null ||
      !reference.hasShapeTree ||
      !reference.viaPredicate
    ) {
      throw new Error(`shape tree ${treeId} has a reference missing hasShapeTree/viaPredicate`)
    }
    const key = `${reference.hasShapeTree} ${reference.viaPredicate}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    pairs.push({
      shapeTree: reference.hasShapeTree,
      viaPredicate: DataFactory.namedNode(reference.viaPredicate),
    })
  }
  return pairs
}

export async function fromJsonLd(doc: unknown, id: string): Promise<ShapeTreeData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: SHAPE_TREE_FRAME_TERMS,
    overrides: {
      references: { '@embed': '@once' },
    },
  })) as unknown as FramedShapeTree
  return {
    ...projectNode(framed, SHAPE_TREE_TERMS),
    descriptionLanguages: await documentValues(doc, id, SHAPETREES.usesLanguage),
    references: referenceNodes(framed.references, id),
  }
}

export function toJsonLd(data: ShapeTreeData): Record<string, unknown> {
  return withContext(dataModelContext, {
    ...data,
    references: data.references.map((reference) => ({
      hasShapeTree: reference.shapeTree,
      viaPredicate: reference.viaPredicate.value,
    })),
  })
}

export async function getDescription(
  tree: ShapeTreeData,
  lang: string,
  fetch: WhatwgFetch
): Promise<ShapeTreeDescriptionData | null> {
  const doc = await fetchJsonLd(tree.id, fetch)
  const sets = await frameMatches(
    doc,
    dataModelContext,
    { descriptionLanguages: { '@embed': '@never' } },
    `${tree.id} description sets`
  )
  const descriptionSet = sets.find((candidate) =>
    strs(candidate, 'descriptionLanguages').includes(lang)
  )
  const descriptionSetIri = descriptionSet?.id
  if (!descriptionSetIri) {
    return null
  }
  const descriptions = await frameMatches(
    doc,
    dataModelContext,
    {
      [SHAPETREES.describes]: { '@id': tree.id, '@embed': '@never' },
      [SHAPETREES.inDescriptionSet]: { '@id': descriptionSetIri, '@embed': '@never' },
    },
    `${tree.id} description`
  )
  const description = descriptions.find(
    (candidate) => framedValue(candidate[SHAPETREES.inDescriptionSet]) === descriptionSetIri
  )
  const descriptionIri = description?.id as string | undefined
  return descriptionIri
    ? shapeTreeDescriptionFromJsonLd(await fetchJsonLd(descriptionIri, fetch), descriptionIri)
    : null
}
