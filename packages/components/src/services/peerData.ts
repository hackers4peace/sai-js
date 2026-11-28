import {
  DataRegistration,
  Grant,
  ShapeTree,
  childIris,
  frameDataInstanceFromDoc,
  grantDataInstances,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@janeirodigital/interop-data-model'
import type { GrantData, ShapeTreeData } from '@janeirodigital/interop-data-model'
import { CONTEXT, asScopeTerm, fetchJsonLd, loader } from '@janeirodigital/interop-utils'

import type { ResolvedContext } from './Context.js'
import { getReciprocalGrants, sparqlTransportFor } from './queries/org.js'
import { listSocialAgentRegistrations } from './SocialAgentRegistry.js'

const loadShapeTree = loader(ShapeTree.fromJsonLd)

export class PeerProxyError extends Error {
  constructor(
    message: string,
    public readonly status?: number
  ) {
    super(message)
    this.name = 'PeerProxyError'
  }
}

export async function fetchPeerDocument(
  ctx: ResolvedContext,
  storage: string,
  targetId: string
): Promise<unknown> {
  let storageFetch: Awaited<ReturnType<ResolvedContext['storageFetch']>>
  try {
    storageFetch = await ctx.storageFetch(storage)
  } catch (error: unknown) {
    throw new PeerProxyError(`no access to ${targetId} on ${storage}: ${(error as Error).message}`)
  }
  try {
    return await fetchJsonLd(targetId, storageFetch)
  } catch (error: unknown) {
    const status = (error as { status?: number }).status
    throw new PeerProxyError(
      status === undefined
        ? `no access to ${targetId} on ${storage}: ${(error as Error).message}`
        : `upstream ${status} for ${targetId}: ${(error as Error).message}`,
      status
    )
  }
}

export async function peerRegistrationOfInstance(
  ctx: ResolvedContext,
  instanceIri: string
): Promise<{ id: string; storage: string } | undefined> {
  const transport = sparqlTransportFor(ctx)
  const seen = new Set<string>()
  for (const registration of await listSocialAgentRegistrations(ctx)) {
    if (!registration.reciprocalRegistration) {
      continue
    }
    const grants = await getReciprocalGrants(transport, registration.reciprocalRegistration)
    for (const grant of grants) {
      const candidate = grantRegistration(grant)
      if (!candidate || seen.has(candidate)) {
        continue
      }
      seen.add(candidate)
      if (
        (await dataRegistrationContains(ctx, grantStorage(grant), candidate)).includes(instanceIri)
      ) {
        return { id: candidate, storage: grantStorage(grant) }
      }
    }
  }
  return undefined
}

export async function dataRegistrationContains(
  ctx: ResolvedContext,
  storage: string,
  registrationIri: string
): Promise<Array<string>> {
  const doc = await fetchPeerDocument(ctx, storage, registrationIri)
  return (await DataRegistration.fromJsonLd(doc, registrationIri)).contains
}

export async function peerInstanceNode(
  ctx: ResolvedContext,
  storage: string,
  instanceId: string,
  shapeTree: ShapeTreeData
): Promise<Record<string, unknown>> {
  return frameDataInstanceFromDoc(
    await fetchPeerDocument(ctx, storage, instanceId),
    instanceId,
    shapeTree
  )
}

export async function* peerInstanceIris(
  ctx: ResolvedContext,
  accessGrant: GrantData
): AsyncIterable<string> {
  switch (asScopeTerm(accessGrant.scopeOfGrant)) {
    case CONTEXT.AllFromRegistry:
      yield* await dataRegistrationContains(
        ctx,
        grantStorage(accessGrant),
        grantRegistration(accessGrant)
      )
      break
    case CONTEXT.SelectedFromRegistry:
      yield* grantDataInstances(accessGrant)
      break
    case CONTEXT.Inherited: {
      const parentGrant = await Grant.fromJsonLd(
        await fetchPeerDocument(ctx, grantStorage(accessGrant), accessGrant.inheritsFromGrant),
        accessGrant.inheritsFromGrant
      )
      for await (const parentIri of peerInstanceIris(ctx, parentGrant)) {
        const parentShapeTree = await loadShapeTree(grantShapeTree(parentGrant), ctx.session.fetch)
        yield* childIris(
          await peerInstanceNode(ctx, grantStorage(accessGrant), parentIri, parentShapeTree),
          parentShapeTree,
          grantShapeTree(accessGrant)
        )
      }
      break
    }
    default:
      throw new Error(`Unknown scope: ${accessGrant.scopeOfGrant}`)
  }
}
