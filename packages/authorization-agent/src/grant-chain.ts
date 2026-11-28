import {
  grantAccessModes,
  grantAssigner,
  grantDataInstances,
  grantDataOwner,
  grantGrantee,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@janeirodigital/interop-data-model'
import type { GrantData } from '@janeirodigital/interop-data-model'
import { CONTEXT, asAccessModeTerm, asScopeTerm } from '@janeirodigital/interop-utils'

const SCOPE_ORDER: Record<string, number> = {
  [CONTEXT.All]: 4,
  [CONTEXT.AllFromAgent]: 3,
  [CONTEXT.AllFromRole]: 3,
  [CONTEXT.AllFromRegistry]: 2,
  [CONTEXT.SelectedFromRegistry]: 1,
  [CONTEXT.Inherited]: 0,
}

function upstreamKey(dataOwner: string, grantee: string | undefined, grant: GrantData): string {
  return `${dataOwner}\u0000${grantee ?? ''}\u0000${grantShapeTree(grant)}\u0000${grantRegistration(grant)}\u0000${grantStorage(grant)}`
}

export function scopeCovers(upstream: string | undefined, downstream: string | undefined): boolean {
  if (!upstream || !downstream) {
    return false
  }
  const upTerm = asScopeTerm(upstream) ?? upstream
  const downTerm = asScopeTerm(downstream) ?? downstream
  if (upTerm === downTerm) {
    return true
  }
  if (upTerm === CONTEXT.All) {
    return true
  }
  const up = SCOPE_ORDER[upTerm]
  const down = SCOPE_ORDER[downTerm]
  if (up === undefined || down === undefined) {
    return false
  }

  if (downTerm === CONTEXT.Inherited) {
    return up >= SCOPE_ORDER[CONTEXT.AllFromRegistry]
  }
  if (upTerm === CONTEXT.Inherited) {
    return false
  }
  return up > down
}

export function accessModesCover(
  upstream: ReadonlyArray<string> | undefined,
  downstream: ReadonlyArray<string> | undefined
): boolean {
  const required = downstream ?? []
  if (required.length === 0) {
    return false
  }
  const available = new Set((upstream ?? []).map((mode) => asAccessModeTerm(mode) ?? mode))
  return required.every((mode) => available.has(asAccessModeTerm(mode) ?? mode))
}

export function selectedInstancesCover(
  scopeOfGrant: string | undefined,
  hasDataInstance: ReadonlyArray<string> | undefined,
  requested: ReadonlyArray<string>
): boolean {
  if (requested.length === 0) {
    return true
  }
  const scope = asScopeTerm(scopeOfGrant) ?? scopeOfGrant
  if (
    scope === CONTEXT.All ||
    scope === CONTEXT.AllFromAgent ||
    scope === CONTEXT.AllFromRole ||
    scope === CONTEXT.AllFromRegistry
  ) {
    return true
  }
  if (scope !== CONTEXT.SelectedFromRegistry) {
    return false
  }
  const available = new Set(hasDataInstance ?? [])
  return requested.every((instance) => available.has(instance))
}

export function instancesCover(upstream: GrantData, downstream: GrantData): boolean {
  if (asScopeTerm(downstream.scopeOfGrant) !== CONTEXT.SelectedFromRegistry) {
    return true
  }
  return selectedInstancesCover(
    upstream.scopeOfGrant,
    grantDataInstances(upstream),
    grantDataInstances(downstream)
  )
}

export function grantCovers(upstream: GrantData, downstream: GrantData): boolean {
  const upstreamShapeTree = grantShapeTree(upstream)
  const downstreamShapeTree = grantShapeTree(downstream)
  if (!upstreamShapeTree || !downstreamShapeTree) {
    return false
  }
  const upstreamRegistration = grantRegistration(upstream)
  const downstreamRegistration = grantRegistration(downstream)
  const needsRegistration =
    asScopeTerm(upstream.scopeOfGrant) !== CONTEXT.AllFromAgent &&
    asScopeTerm(downstream.scopeOfGrant) !== CONTEXT.AllFromAgent
  if (needsRegistration && (!upstreamRegistration || !downstreamRegistration)) {
    return false
  }
  return (
    grantDataOwner(upstream) === grantDataOwner(downstream) &&
    grantGrantee(upstream) === grantAssigner(downstream) &&
    upstreamShapeTree === downstreamShapeTree &&
    upstreamRegistration === downstreamRegistration &&
    grantStorage(upstream) === grantStorage(downstream) &&
    scopeCovers(upstream.scopeOfGrant, downstream.scopeOfGrant) &&
    accessModesCover(grantAccessModes(upstream), grantAccessModes(downstream)) &&
    instancesCover(upstream, downstream)
  )
}

export function parentCoversChild(parent: GrantData, child: GrantData): boolean {
  return (
    asScopeTerm(child.scopeOfGrant) === CONTEXT.Inherited &&
    grantDataOwner(parent) === grantDataOwner(child) &&
    grantAssigner(parent) === grantAssigner(child) &&
    grantGrantee(parent) === grantGrantee(child) &&
    grantStorage(parent) === grantStorage(child)
  )
}

export function grantChainValidity(
  grants: ReadonlyArray<GrantData>,
  removed: Iterable<string> = []
): Map<string, boolean> {
  const removedSet = new Set(removed)
  const byId = new Map<string, GrantData>()
  for (const grant of grants) {
    if (grant.id) {
      byId.set(grant.id, grant)
    }
  }

  const valid = new Map<string, boolean>()
  for (const [id, grant] of byId) {
    valid.set(
      id,
      !removedSet.has(id) &&
        !grant.inheritsFromGrant &&
        grantAssigner(grant) === grantDataOwner(grant)
    )
  }

  const upstreamIndex = new Map<string, Array<GrantData>>()
  for (const grant of byId.values()) {
    const key = upstreamKey(grantDataOwner(grant), grantGrantee(grant), grant)
    const list = upstreamIndex.get(key) ?? []
    list.push(grant)
    upstreamIndex.set(key, list)
  }
  const candidatesFor = (grant: GrantData): Array<GrantData> =>
    upstreamIndex.get(upstreamKey(grantDataOwner(grant), grantAssigner(grant), grant)) ?? []

  let changed = true
  while (changed) {
    changed = false
    for (const [id, grant] of byId) {
      if (valid.get(id) || removedSet.has(id)) {
        continue
      }

      let next = false
      if (grant.inheritsFromGrant) {
        const parent = byId.get(grant.inheritsFromGrant)
        const parentValid =
          !!parent && valid.get(parent.id!) === true && parentCoversChild(parent, grant)
        if (parentValid) {
          if (grantAssigner(grant) === grantDataOwner(grant)) {
            next = true
          } else {
            for (const candidate of candidatesFor(grant)) {
              if (candidate.id === id) {
                continue
              }
              if (valid.get(candidate.id!) !== true) {
                continue
              }
              if (grantCovers(candidate, grant)) {
                next = true
                break
              }
            }
          }
        }
      } else if (grantAssigner(grant) !== grantDataOwner(grant)) {
        for (const candidate of candidatesFor(grant)) {
          if (candidate.id === id) {
            continue
          }
          if (valid.get(candidate.id!) !== true) {
            continue
          }
          if (grantCovers(candidate, grant)) {
            next = true
            break
          }
        }
      }
      if (next) {
        valid.set(id, true)
        changed = true
      }
    }
  }

  return valid
}

export function invalidGrantsAfterRemoval(
  grants: ReadonlyArray<GrantData>,
  removed: Iterable<string> = []
): Array<GrantData> {
  const removedSet = new Set(removed)
  const validBefore = grantChainValidity(grants)
  const validAfter = grantChainValidity(grants, removedSet)

  const invalid = new Set<string>()
  for (const grant of grants) {
    if (!grant.id) {
      continue
    }
    if (removedSet.has(grant.id)) {
      invalid.add(grant.id)
      continue
    }
    if (validBefore.get(grant.id) === true && validAfter.get(grant.id) !== true) {
      invalid.add(grant.id)
    }
  }

  let changed = true
  while (changed) {
    changed = false
    for (const grant of grants) {
      if (!grant.id || invalid.has(grant.id)) {
        continue
      }
      if (grant.inheritsFromGrant && invalid.has(grant.inheritsFromGrant)) {
        invalid.add(grant.id)
        changed = true
      }
    }
  }

  return grants.filter((grant) => !grant.id || invalid.has(grant.id))
}

export function isGrantValid(
  grant: GrantData,
  grants: ReadonlyArray<GrantData>,
  removed: Iterable<string> = []
): boolean {
  if (!grant.id) {
    return false
  }
  return grantChainValidity(grants, removed).get(grant.id) === true
}
