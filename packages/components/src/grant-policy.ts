import {
  accessModesCover,
  instancesCover,
  scopeCovers,
} from '@hackers4peace/sai-authorization-agent'
import {
  grantAccessModes,
  grantAssigner,
  grantDataOwner,
  grantGrantee,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@hackers4peace/sai-data-model'
import type { FinalGrantData, GrantData, OdrlPolicy } from '@hackers4peace/sai-data-model'
import { CONTEXT, asScopeTerm } from '@hackers4peace/sai-utils'

export function firstDataOwner(policy: OdrlPolicy): string {
  return policy.permission[0]?.target.owner ?? ''
}

export function grantFromPolicy(
  policy: OdrlPolicy,
  id: string,
  envelopeScope: string
): FinalGrantData {
  return {
    id,
    type: [CONTEXT.AccessGrant],
    access: [policy],
    scopeOfGrant: asScopeTerm(policy.scopeOfGrant) ?? asScopeTerm(envelopeScope) ?? '',
  }
}

export interface GrantClaimCoverageOptions {
  assignees?: Iterable<string>
}

export function grantCoversClaim(
  grant: GrantData,
  policy: OdrlPolicy,
  options: GrantClaimCoverageOptions = {}
): boolean {
  const claim = grantFromPolicy(policy, 'urn:sai:access-claim', policy.scopeOfGrant ?? '')
  if (grantAssigner(claim) && grantAssigner(claim) !== grantAssigner(grant)) {
    return false
  }
  const claimShapeTree = grantShapeTree(claim)
  const grantShapeTreeValue = grantShapeTree(grant)
  if (!grantShapeTreeValue || !claimShapeTree) {
    return false
  }
  const claimRegistration = grantRegistration(claim)
  const grantRegistrationValue = grantRegistration(grant)
  const needsRegistration =
    asScopeTerm(grant.scopeOfGrant) !== CONTEXT.AllFromAgent &&
    asScopeTerm(claim.scopeOfGrant) !== CONTEXT.AllFromAgent
  if (needsRegistration && (!grantRegistrationValue || !claimRegistration)) {
    return false
  }
  const assignees = options.assignees ? new Set(options.assignees) : undefined
  const claimGrantee = grantGrantee(claim)
  const grantGranteeValue = grantGrantee(grant)
  const assigneeMatches =
    assignees !== undefined
      ? !!claimGrantee &&
        assignees.has(claimGrantee) &&
        !!grantGranteeValue &&
        assignees.has(grantGranteeValue)
      : grantGranteeValue === claimGrantee
  return (
    grantDataOwner(grant) === grantDataOwner(claim) &&
    assigneeMatches &&
    grantShapeTreeValue === claimShapeTree &&
    grantRegistrationValue === claimRegistration &&
    grantStorage(grant) === grantStorage(claim) &&
    scopeCovers(grant.scopeOfGrant, claim.scopeOfGrant) &&
    accessModesCover(grantAccessModes(grant), grantAccessModes(claim)) &&
    instancesCover(grant, claim)
  )
}
