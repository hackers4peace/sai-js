import {
  INTEROP,
  LWS,
  ODRL,
  ODRL_ID_JAG_CONTEXT,
  RDF,
  SHAPETREES,
  toStore,
} from '@janeirodigital/interop-utils'
import type { Term } from '@rdfjs/types'
import { BadRequestHttpError } from '@solid/community-server'
import { DataFactory } from 'n3'
import type { Store } from 'n3'

// oxlint-disable-next-line typescript/unbound-method -- n3's DataFactory methods never read `this`
const { namedNode } = DataFactory

const GRANT_SCOPES = new Set<string>([
  INTEROP.SelectedFromRegistry,
  INTEROP.AllFromRegistry,
  INTEROP.Inherited,
  INTEROP.AllFromAgent,
])

export interface VerifiedAccessClaim {
  access: Array<unknown>
  context: string
  storage: string
  assigners: Array<string>
  assignees: Array<string>
}

export interface VerifyAccessClaimOptions {
  assignee?: string
}

function badRequest(message: string): never {
  throw new BadRequestHttpError(`Invalid ODRL access claim: ${message}`)
}

function oneIri(store: Store, subject: Term, predicate: string, what: string): string {
  const values = store.getObjects(subject, namedNode(predicate), null)
  if (values.length !== 1 || values[0].termType !== 'NamedNode') {
    badRequest(`${what} needs exactly one IRI value.`)
  }
  return values[0].value
}

function iriValues(store: Store, subject: Term, predicate: string, what: string): Array<string> {
  const values = store.getObjects(subject, namedNode(predicate), null)
  if (values.length === 0 || values.some((term) => term.termType !== 'NamedNode')) {
    badRequest(`${what} needs at least one IRI value.`)
  }
  return values.map((term) => term.value)
}

export async function verifyAccessClaim(
  access: unknown,
  context: unknown,
  expectedStorage?: string,
  options: VerifyAccessClaimOptions = {}
): Promise<VerifiedAccessClaim> {
  if (context !== ODRL_ID_JAG_CONTEXT) {
    badRequest(`the JSON-LD context needs to be ${ODRL_ID_JAG_CONTEXT}.`)
  }
  if (!Array.isArray(access) || access.length === 0) {
    badRequest('the access claim needs to be a non-empty array of ODRL policies.')
  }

  let store: Store
  try {
    store = await toStore({ '@context': context, '@graph': access })
  } catch (error: unknown) {
    badRequest((error as Error).message)
  }

  const policyNodes = new Set(store.getSubjects(namedNode(ODRL.permission), null, null))
  if (policyNodes.size === 0) {
    badRequest('at least one ODRL policy with a permission is required.')
  }
  for (const policy of policyNodes) {
    oneIri(store, policy, ODRL.profile, 'odrl:profile')
    const scope = oneIri(store, policy, INTEROP.scopeOfGrant, 'interop:scopeOfGrant')
    if (!GRANT_SCOPES.has(scope)) {
      badRequest(`${scope} is not a supported grant scope.`)
    }
    if (store.getObjects(policy, namedNode(INTEROP.registeredShapeTree), null).length > 0) {
      badRequest('interop:registeredShapeTree belongs on the target, not the policy.')
    }
  }

  const permissions = store.getObjects(null, namedNode(ODRL.permission), null)
  const assigners = new Set<string>()
  const assignees = new Set<string>()
  const targets = new Set<string>()
  for (const permission of permissions) {
    const permissionAssigners = store.getObjects(permission, namedNode(ODRL.assigner), null)
    if (permissionAssigners.length > 1) {
      badRequest('odrl:assigner needs at most one IRI value.')
    }
    for (const assigner of permissionAssigners) {
      if (assigner.termType !== 'NamedNode') {
        badRequest('odrl:assigner needs an IRI value.')
      }
      assigners.add(assigner.value)
    }
    assignees.add(oneIri(store, permission, ODRL.assignee, 'odrl:assignee'))
    iriValues(store, permission, ODRL.action, 'odrl:action')
    for (const target of iriValues(store, permission, ODRL.target, 'odrl:target')) {
      targets.add(target)
    }
  }
  if (targets.size === 0) {
    badRequest('at least one odrl:target is required.')
  }
  if (options.assignee !== undefined) {
    if (assignees.size !== 1 || !assignees.has(options.assignee)) {
      badRequest(`the claim needs to be assigned to ${options.assignee}.`)
    }
  }

  const storages = new Set<string>()
  for (const target of targets) {
    storages.add(oneIri(store, namedNode(target), LWS.storage, 'lws:storage'))
    oneIri(store, namedNode(target), INTEROP.dataOwner, 'interop:dataOwner')
    iriValues(store, namedNode(target), ODRL.source, 'odrl:source')

    const types = new Set(
      store.getObjects(namedNode(target), namedNode(RDF.type), null).map((term) => term.value)
    )
    if (!types.has(SHAPETREES.ShapeTree)) {
      oneIri(store, namedNode(target), INTEROP.registeredShapeTree, 'interop:registeredShapeTree')
    }
    if (types.has(ODRL.Asset)) {
      oneIri(store, namedNode(target), INTEROP.hasDataRegistration, 'interop:hasDataRegistration')
    }
  }
  if (storages.size !== 1) {
    badRequest('every target needs to be bound to the same lws:storage.')
  }
  const [storage] = [...storages]
  if (expectedStorage !== undefined && storage !== expectedStorage) {
    badRequest(`the claim is for ${storage}, not the requested storage ${expectedStorage}.`)
  }

  return {
    access,
    context,
    storage,
    assigners: [...assigners],
    assignees: [...assignees],
  }
}

const freshId = (): string => `urn:uuid:${crypto.randomUUID()}`

const HIDDEN_CLAIM_FIELDS = new Set([
  'id',
  'uid',
  'act',
  'requester',
  'inheritsFromGrant',
  'hasInheritingGrant',
])

function sanitizeClaimNode(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeClaimNode)
  }
  if (!value || typeof value !== 'object') {
    return value
  }
  const result: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (HIDDEN_CLAIM_FIELDS.has(key)) {
      continue
    }
    result[key] = sanitizeClaimNode(nested)
  }
  return result
}

function cloneClaimNode(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneClaimNode)
  }
  if (!value || typeof value !== 'object') {
    return value
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
      key,
      cloneClaimNode(nested),
    ])
  )
}

export function setAccessClaimAssignee(access: Array<unknown>, assignee: string): Array<unknown> {
  return access.map((raw) => {
    const policy = cloneClaimNode(raw) as Record<string, unknown>
    delete policy.assigner
    policy.assignee = assignee
    if (Array.isArray(policy.permission)) {
      policy.permission = policy.permission.map((rawPermission) => {
        const permission = rawPermission as Record<string, unknown>
        delete permission.assigner
        permission.assignee = assignee
        return permission
      })
    }
    return policy
  })
}

export function rewriteAccessClaim(access: Array<unknown>, assignee: string): Array<unknown> {
  const entries = access.map((raw) => {
    const policy = raw as Record<string, unknown>
    const inherited = Array.isArray(policy.inheritsFromGrant)
      ? policy.inheritsFromGrant
      : policy.inheritsFromGrant
        ? [policy.inheritsFromGrant]
        : []
    return {
      raw,
      newId: freshId(),
      refs: [policy.uid, policy.id].filter(
        (value): value is string => typeof value === 'string' && value.length > 0
      ),
      inherited: inherited.filter(
        (value): value is string => typeof value === 'string' && value.length > 0
      ),
    }
  })
  const byRef = new Map<string, string>()
  for (const entry of entries) {
    for (const ref of entry.refs) {
      byRef.set(ref, entry.newId)
    }
  }

  return entries.map(({ raw, newId, inherited }) => {
    const policy = sanitizeClaimNode(raw) as Record<string, unknown>
    delete policy.target
    delete policy.action
    delete policy.assigner
    policy.id = newId
    policy.uid = newId
    policy.assignee = assignee
    const remapped = inherited
      .map((ref) => byRef.get(ref))
      .filter((ref): ref is string => typeof ref === 'string')
    if (remapped.length === 1) {
      policy.inheritsFromGrant = remapped[0]
    } else if (remapped.length > 1) {
      policy.inheritsFromGrant = remapped
    }
    if (Array.isArray(policy.permission)) {
      policy.permission = policy.permission.map((rawPermission) => {
        const permission = sanitizeClaimNode(rawPermission) as Record<string, unknown>
        permission.id = freshId()
        permission.uid = permission.id
        delete permission.assigner
        permission.assignee = assignee
        if (permission.target && typeof permission.target === 'object') {
          const target = permission.target as Record<string, unknown>
          target.id = freshId()
          target.uid = target.id
        }
        return permission
      })
    }
    return policy
  })
}
