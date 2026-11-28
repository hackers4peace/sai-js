import {
  getAccessGrant,
  getAccessGrantsForGrantee,
  getRegistryGrants,
  localSparqlTransport,
} from '@janeirodigital/interop-authorization-agent'
import { grantAssigner, grantGrantee, grantStorage } from '@janeirodigital/interop-data-model'
import type { GrantData, OdrlPolicy } from '@janeirodigital/interop-data-model'
import { CONTEXT, asScopeTerm, ODRL_ID_JAG_CONTEXT } from '@janeirodigital/interop-utils'

import type { VerifiedAccessClaim } from './access-claim.js'
import { verifyAccessClaim } from './access-claim.js'
import { buildSessionManager } from './builders/sessionManager.js'
import { grantCoversClaim } from './grant-policy.js'

export interface AccessClaimValidationInput {
  assigner?: string
  subject: string
  client: string
  access: Array<unknown>
  context: string
  storage: string
}

export interface AccessClaimLookupInput {
  subject: string
  client: string
  storage: string
  forStorage?: boolean
}

const SCOPE_RANK: Record<string, number> = {
  [CONTEXT.SelectedFromRegistry]: 3,
  [CONTEXT.Inherited]: 2,
  [CONTEXT.AllFromRegistry]: 1,
  [CONTEXT.AllFromAgent]: 0,
}

function grantEdgeRank(batch: Array<GrantData>): number {
  return Math.max(
    ...batch.map((grant) => SCOPE_RANK[asScopeTerm(grant.scopeOfGrant) ?? grant.scopeOfGrant] ?? -1)
  )
}

function isRegistrationLevelEdge(batch: Array<GrantData>): boolean {
  return batch.some((grant) => asScopeTerm(grant.scopeOfGrant) !== CONTEXT.SelectedFromRegistry)
}

function mostSpecificGrantEdge(grants: Array<GrantData>, forStorage: boolean): Array<GrantData> {
  const byAssigner = new Map<string, Array<GrantData>>()
  for (const grant of grants) {
    const assigner = grantAssigner(grant)
    const bucket = byAssigner.get(assigner)
    if (bucket) {
      bucket.push(grant)
    } else {
      byAssigner.set(assigner, [grant])
    }
  }
  const edges = [...byAssigner.entries()]
  const registrationLevel = forStorage
    ? edges.filter(([, batch]) => isRegistrationLevelEdge(batch))
    : []
  const candidates = registrationLevel.length > 0 ? registrationLevel : edges
  const [best] = candidates.toSorted(([assignerA, batchA], [assignerB, batchB]) => {
    const byRank = grantEdgeRank(batchB) - grantEdgeRank(batchA)
    if (byRank !== 0) {
      return byRank
    }
    const bySize = batchB.length - batchA.length
    if (bySize !== 0) {
      return bySize
    }
    return assignerA.localeCompare(assignerB)
  })
  return best ? best[1] : []
}

export interface AccessClaimValidator {
  validate(input: AccessClaimValidationInput): Promise<string | undefined>
  find?(input: AccessClaimLookupInput): Promise<VerifiedAccessClaim | undefined>
}

function usableGrants(grants: Array<GrantData>): Array<GrantData> {
  const ids = new Set(grants.map((grant) => grant.id))
  return grants.filter((grant) => !grant.inheritsFromGrant || ids.has(grant.inheritsFromGrant))
}

function matchingAssigners(
  access: Array<unknown>,
  grants: Array<GrantData>,
  assignees: Iterable<string>
): Set<string> {
  const usable = usableGrants(grants)
  let matches: Set<string> | undefined
  for (const raw of access) {
    const policy = raw as OdrlPolicy
    const assigners = new Set(
      usable
        .filter((grant) => grantCoversClaim(grant, policy, { assignees }))
        .map((grant) => grantAssigner(grant))
    )
    if (assigners.size === 0) {
      return new Set()
    }
    matches = matches
      ? new Set([...matches].filter((assigner) => assigners.has(assigner)))
      : assigners
    if (matches.size === 0) {
      return matches
    }
  }
  return matches ?? new Set()
}

export class DelegatedAccessClaimValidator implements AccessClaimValidator {
  public async find(input: AccessClaimLookupInput): Promise<VerifiedAccessClaim | undefined> {
    const relevant = await this.visibleGrants(input.subject, input.client, input.storage)
    const appSpecific = relevant.filter(
      (grant) => grantAssigner(grant) === input.subject && grantGrantee(grant) === input.client
    )
    const received = relevant.filter((grant) => grantGrantee(grant) === input.subject)
    const selected =
      appSpecific.length > 0
        ? appSpecific
        : mostSpecificGrantEdge(received, input.forStorage !== false)
    if (selected.length === 0) {
      return undefined
    }

    const byId = new Map(selected.map((grant) => [grant.id, grant]))
    const policies = selected.flatMap((grant) => {
      const parent = grant.inheritsFromGrant ? byId.get(grant.inheritsFromGrant) : undefined
      const parentPolicy = parent?.access[0]
      const parentRef = parentPolicy?.uid ?? parentPolicy?.id
      return grant.access.map((policy) => ({
        ...policy,
        ...(parentRef ? { inheritsFromGrant: parentRef } : {}),
      }))
    })

    return verifyAccessClaim(policies, ODRL_ID_JAG_CONTEXT, input.storage)
  }

  public async validate(input: AccessClaimValidationInput): Promise<string | undefined> {
    if (input.assigner) {
      const grants = await this.assignerGrants(input.assigner)
      if (
        !matchingAssigners(input.access, grants, [input.subject, input.client]).has(input.assigner)
      ) {
        throw new Error(`no existing grant issued by ${input.assigner} covers the delegated claim`)
      }
      return input.assigner
    }

    const visible = await this.visibleGrants(input.subject, input.client, input.storage)
    const assignees = [input.subject, input.client]
    const candidates = [...new Set(visible.map((grant) => grantAssigner(grant)))]
      .flatMap((assigner) => {
        const grants = visible.filter((grant) => grantAssigner(grant) === assigner)
        return matchingAssigners(input.access, grants, assignees).size > 0
          ? [{ assigner, grants }]
          : []
      })
      .toSorted(
        (a, b) =>
          grantEdgeRank(b.grants) - grantEdgeRank(a.grants) || a.assigner.localeCompare(b.assigner)
      )
    if (candidates.length === 0) {
      throw new Error('no existing grant covers the delegated claim')
    }

    for (const { assigner } of candidates) {
      const grants = await this.assignerGrants(assigner)
      if (matchingAssigners(input.access, grants, assignees).has(assigner)) {
        return assigner
      }
    }
    throw new Error('no grant in the assigner registry covers the delegated claim')
  }

  private async visibleGrants(
    subject: string,
    client: string,
    storage: string
  ): Promise<Array<GrantData>> {
    let session: Awaited<ReturnType<ReturnType<typeof buildSessionManager>['getSession']>>
    try {
      session = await buildSessionManager().getSession(subject)
    } catch (error: unknown) {
      throw new Error(
        `no local grant registry for the claim subject ${subject}: ${(error as Error).message}`,
        { cause: error }
      )
    }

    const transport = localSparqlTransport(session.sparqlEndpoint)
    const [subjectGrants, clientGrants] = await Promise.all([
      getAccessGrantsForGrantee(transport, subject),
      getAccessGrantsForGrantee(transport, client),
    ])
    const ids = [...new Set([...subjectGrants, ...clientGrants].map((entry) => entry.grant))]
    const grants = (
      await Promise.all(
        ids.map(async (id) => {
          try {
            return await getAccessGrant(transport, id)
          } catch {
            return undefined
          }
        })
      )
    ).filter((grant): grant is GrantData => grant !== undefined)

    return grants.filter((grant) => grantStorage(grant) === storage)
  }

  private async assignerGrants(assigner: string): Promise<Array<GrantData>> {
    let session: Awaited<ReturnType<ReturnType<typeof buildSessionManager>['getSession']>>
    try {
      session = await buildSessionManager().getSession(assigner)
    } catch (error: unknown) {
      throw new Error(
        `no local grant registry for the claim assigner ${assigner}: ${(error as Error).message}`,
        { cause: error }
      )
    }

    const transport = localSparqlTransport(session.sparqlEndpoint)
    return getRegistryGrants(transport, session.registrySet.hasGrantRegistry.id)
  }
}
