import type { DatasetCore, Quad, Term } from '@rdfjs/types'

export const getOneMatchingQuad = (
  dataset: DatasetCore,
  subject?: Term,
  predicate?: Term,
  object?: Term,
  graph?: Term
): Quad | undefined => {
  const matches = dataset.match(subject, predicate, object, graph)
  return [...matches].shift()
}

export const getAllMatchingQuads = (
  dataset: DatasetCore,
  subject?: Term,
  predicate?: Term,
  object?: Term,
  graph?: Term
): Array<Quad> => [...dataset.match(subject, predicate, object, graph)]
