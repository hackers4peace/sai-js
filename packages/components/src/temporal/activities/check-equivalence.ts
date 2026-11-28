import {
  grantAssigner,
  grantDataInstances,
  grantDataOwner,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@janeirodigital/interop-data-model'
import type { GrantData } from '@janeirodigital/interop-data-model'

function scalarFields(grant: GrantData): Array<string> {
  return [
    grantAssigner(grant),
    grantDataOwner(grant),
    grantShapeTree(grant),
    grantRegistration(grant),
    grantStorage(grant),
    grant.scopeOfGrant ?? '',
  ]
}

export interface GrantTree {
  grant: GrantData
  children: Array<GrantTree>
}

export interface GrantNodePair {
  generated: GrantData
  existing: GrantData
}

export interface GrantTreePair {
  generated: GrantTree
  existing: GrantTree
  nodes: Array<GrantNodePair>
}

function sameSet(
  a: ReadonlyArray<string> | undefined,
  b: ReadonlyArray<string> | undefined
): boolean {
  const left = new Set(a ?? [])
  const right = new Set(b ?? [])
  if (left.size !== right.size) {
    return false
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false
    }
  }
  return true
}

function accessShape(grant: GrantData): Array<string> {
  return grant.access
    .flatMap((policy) => policy.permission)
    .map((permission) =>
      [
        permission.assigner,
        permission.assignee,
        permission.target.owner ?? '',
        [...new Set(permission.action)].toSorted().join(','),
        [...new Set(permission.target.type)].toSorted().join(','),
        [...new Set(permission.target.source)].toSorted().join(','),
      ].join('\u0000')
    )
    .toSorted()
}

export function grantFieldsEqual(a: GrantData, b: GrantData): boolean {
  const scalarsA = scalarFields(a)
  const scalarsB = scalarFields(b)
  if (scalarsA.some((value, index) => value !== scalarsB[index])) {
    return false
  }
  return (
    sameSet(grantDataInstances(a), grantDataInstances(b)) && sameSet(accessShape(a), accessShape(b))
  )
}

function declaredChildIds(grant: GrantData): Array<string> {
  return (grant.hasInheritingGrant ?? []).filter(
    (child): child is string => typeof child === 'string'
  )
}

function isComplete(tree: GrantTree): boolean {
  const declared = new Set(declaredChildIds(tree.grant))
  if (declared.size !== tree.children.length) {
    return false
  }
  for (const child of tree.children) {
    if (!child.grant.id || !declared.has(child.grant.id)) {
      return false
    }
  }
  return tree.children.every(isComplete)
}

export function grantTrees(grants: Array<GrantData>): Array<GrantTree> {
  const byId = new Map<string, GrantTree>()
  for (const grant of grants) {
    if (grant.id && !byId.has(grant.id)) {
      byId.set(grant.id, { grant, children: [] })
    }
  }
  const roots: Array<GrantTree> = []
  for (const tree of byId.values()) {
    const parentId = tree.grant.inheritsFromGrant
    if (!parentId) {
      roots.push(tree)
      continue
    }
    byId.get(parentId)?.children.push(tree)
  }
  return roots.filter(isComplete)
}

function embeddedGrantTree(grant: GrantData): GrantTree {
  const embedded = (grant.hasInheritingGrant ?? []) as Array<unknown>
  return {
    grant,
    children: embedded
      .filter((child): child is GrantData => typeof child === 'object' && child !== null)
      .map((child) => embeddedGrantTree(child)),
  }
}

export function delegatedGrantTrees(grants: Array<GrantData>): Array<GrantTree> {
  return grants.map((grant) => embeddedGrantTree(grant))
}

function pairNodes(generated: GrantTree, existing: GrantTree): Array<GrantNodePair> | undefined {
  if (!grantFieldsEqual(generated.grant, existing.grant)) {
    return undefined
  }
  if (generated.children.length !== existing.children.length) {
    return undefined
  }

  const used = new Set<number>()
  const nodes: Array<GrantNodePair> = [{ generated: generated.grant, existing: existing.grant }]
  for (const generatedChild of generated.children) {
    let matched = false
    for (let index = 0; index < existing.children.length; index += 1) {
      if (used.has(index)) {
        continue
      }
      const childPairs = pairNodes(generatedChild, existing.children[index])
      if (!childPairs) {
        continue
      }
      used.add(index)
      nodes.push(...childPairs)
      matched = true
      break
    }
    if (!matched) {
      return undefined
    }
  }
  return nodes
}

export function treesEqual(generated: GrantTree, existing: GrantTree): boolean {
  return pairNodes(generated, existing) !== undefined
}

export function pairTrees(
  generated: Array<GrantTree>,
  existing: Array<GrantTree>
): Array<GrantTreePair> {
  const used = new Set<number>()
  const pairs: Array<GrantTreePair> = []
  for (const generatedTree of generated) {
    for (let index = 0; index < existing.length; index += 1) {
      if (used.has(index)) {
        continue
      }
      const nodes = pairNodes(generatedTree, existing[index])
      if (!nodes) {
        continue
      }
      used.add(index)
      pairs.push({ generated: generatedTree, existing: existing[index], nodes })
      break
    }
  }
  return pairs
}
