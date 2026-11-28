import { dataInstanceIrisForGrant } from '@janeirodigital/interop-authorization-agent'
import { loadDataInstance } from '@janeirodigital/interop-authorization-agent'
import type { GrantData } from '@janeirodigital/interop-data-model'
import {
  DataRegistration as DataRegistrationModel,
  Grant,
  ShapeTree,
  grantDataOwner,
  grantRegistration,
  grantShapeTree,
  grantStorage,
  labelFromNode,
} from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)
const loadDataRegistration = loader(DataRegistrationModel.fromJsonLd)

import { loader, lwsStorageRoot, pickLanguage } from '@janeirodigital/interop-utils'
import {
  DataInstance,
  DataRegistration,
  DataRegistry as DataRegistrySchema,
  IRI,
} from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import { peerInstanceIris, peerInstanceNode } from './peerData.js'
import {
  getDataRegistration as getDataRegistrationFromSparql,
  contextPod,
  getReciprocalGrants,
  listContained,
  sparqlTransportFor,
  sparqlTransportForPod,
} from './queries/org.js'
import {
  findSocialAgentRegistrationInContext,
  listSocialAgentRegistrations,
} from './SocialAgentRegistry.js'

const buildDataRegistry = async (
  registry: { id: string },
  descriptionsLang: string,
  ctx: ResolvedContext
) => {
  const transport = sparqlTransportForPod(ctx, registry.id)
  const iris = await listContained(transport, registry.id)
  const registrations: Array<Schema.Type<typeof DataRegistration>> = []
  for (const iri of iris) {
    const registration = await getDataRegistrationFromSparql(transport, iri)
    const shapeTree = await loadShapeTree(registration.registeredShapeTree, ctx.session.fetch)
    const shapeTreeDescription = descriptionsLang
      ? await ShapeTree.getDescription(shapeTree, descriptionsLang, ctx.session.fetch)
      : undefined
    registrations.push(
      DataRegistration.make({
        id: IRI.make(registration.id),
        shapeTree: registration.registeredShapeTree,
        dataRegistry: registry.id,
        count: (registration.contains ?? []).length,
        label: pickLanguage(shapeTreeDescription?.label, descriptionsLang),
      })
    )
  }
  return DataRegistrySchema.make({
    id: IRI.make(registry.id),
    label: (await lwsStorageRoot(registry.id, ctx.session.fetch)) ?? registry.id,
    registrations,
  })
}

const buildDataRegistryForGrant = async (
  registryIri: string,
  accessGrants: Array<GrantData>,
  descriptionsLang: string,
  ctx: ResolvedContext
) => {
  const seen = new Set<string>()
  const registrations: Array<Schema.Type<typeof DataRegistration>> = []
  for (const accessGrant of accessGrants) {
    const registration = grantRegistration(accessGrant)
    if (seen.has(registration)) {
      continue
    }
    seen.add(registration)
    const shapeTreeIri = grantShapeTree(accessGrant)
    const shapeTree = await loadShapeTree(shapeTreeIri, ctx.session.fetch)
    const shapeTreeDescription = descriptionsLang
      ? await ShapeTree.getDescription(shapeTree, descriptionsLang, ctx.session.fetch)
      : undefined
    registrations.push(
      DataRegistration.make({
        id: IRI.make(registration),
        shapeTree: shapeTreeIri,
        dataRegistry: registryIri,
        label: pickLanguage(shapeTreeDescription?.label, descriptionsLang),
      })
    )
  }
  return DataRegistrySchema.make({
    id: IRI.make(registryIri),
    label: registryIri,
    registrations,
  })
}

function indexFromGrants(accessGrants: Array<GrantData>): Record<string, Array<GrantData>> {
  return accessGrants.reduce(
    (acc, accessGrant) => {
      const regIri = Grant.dataRegistryIri(accessGrant)
      if (!acc[regIri]) {
        acc[regIri] = [] as Array<GrantData>
      }
      acc[regIri].push(accessGrant)
      return acc
    },
    {} as Record<string, Array<GrantData>>
  )
}

async function reciprocalGrants(
  ctx: ResolvedContext,
  reciprocalIri: string
): Promise<Array<GrantData>> {
  return getReciprocalGrants(sparqlTransportFor(ctx), reciprocalIri)
}

async function accessGrantIndexForAgent(
  ctx: ResolvedContext,
  agentId: string
): Promise<Record<string, Array<GrantData>>> {
  const socialAgentRegistration = await findSocialAgentRegistrationInContext(ctx, agentId)
  const directGrants = socialAgentRegistration?.reciprocalRegistration
    ? await reciprocalGrants(ctx, socialAgentRegistration.reciprocalRegistration)
    : []

  const directIndex = indexFromGrants(directGrants)
  if (Object.keys(directIndex).length > 0) {
    return directIndex
  }

  const scanned: Array<GrantData> = []
  for (const registration of await listSocialAgentRegistrations(ctx)) {
    if (!registration.reciprocalRegistration) {
      continue
    }
    const grants = await reciprocalGrants(ctx, registration.reciprocalRegistration)
    scanned.push(...grants.filter((grant) => grantDataOwner(grant) === agentId))
  }
  return indexFromGrants(scanned)
}

export const getDataRegistries = async (
  ctx: ResolvedContext,
  agentId: string,
  descriptionsLang: string
) => {
  if (agentId === ctx.webId) {
    return Promise.all(
      ctx.registrySet.hasDataRegistry.map((registry) =>
        buildDataRegistry(registry, descriptionsLang, ctx)
      )
    )
  }
  const accessGrantIndex = await accessGrantIndexForAgent(ctx, agentId)
  return Promise.all(
    Object.entries(accessGrantIndex).map(([registryIri, accessGrants]) =>
      buildDataRegistryForGrant(registryIri, accessGrants, descriptionsLang, ctx)
    )
  )
}

export const listDataInstances = async (
  ctx: ResolvedContext,
  agentId: string,
  registrationId: string,
  descriptionsLang = 'en'
) => {
  const dataInstances: Array<ReturnType<typeof DataInstance.make>> = []
  if (agentId === ctx.webId) {
    if (ctx.webId === ctx.userWebId) {
      const dataRegistration = await loadDataRegistration(registrationId, ctx.session.fetch)
      for (const dataInstanceIri of dataRegistration.contains) {
        const dataInstance = await loadDataInstance(
          dataInstanceIri,
          ctx.session.fetch,
          undefined,
          descriptionsLang,
          dataRegistration.id
        )
        dataInstances.push(
          DataInstance.make({
            id: IRI.make(dataInstance.id),
            label: dataInstance.label,
          })
        )
      }
    } else {
      const podUrl = contextPod(ctx, registrationId)
      if (!podUrl) {
        throw new Error(`data registration ${registrationId} is outside the context`)
      }
      const transport = sparqlTransportForPod(ctx, podUrl)
      const dataRegistration = await getDataRegistrationFromSparql(transport, registrationId)
      const shapeTree = await loadShapeTree(dataRegistration.registeredShapeTree, ctx.session.fetch)
      for (const dataInstanceIri of dataRegistration.contains ?? []) {
        const node = await peerInstanceNode(ctx, podUrl, dataInstanceIri, shapeTree)
        dataInstances.push(
          DataInstance.make({
            id: IRI.make(dataInstanceIri),
            label: labelFromNode(node),
          })
        )
      }
    }
  } else {
    const socialAgentRegistration = await findSocialAgentRegistrationInContext(ctx, agentId)
    const transport = sparqlTransportFor(ctx)
    const direct = socialAgentRegistration?.reciprocalRegistration
      ? await reciprocalGrants(ctx, socialAgentRegistration.reciprocalRegistration)
      : []
    const accessGrants: Array<GrantData> = direct.length
      ? direct
      : Object.values(await accessGrantIndexForAgent(ctx, agentId)).flat()
    if (!accessGrants.length) {
      throw new Error(`missing social agent registration: ${agentId}`)
    }
    const seenInstances = new Set<string>()
    for (const accessGrant of accessGrants) {
      if (grantRegistration(accessGrant) !== registrationId) {
        continue
      }
      if (ctx.webId === ctx.userWebId) {
        for await (const instanceId of dataInstanceIrisForGrant(
          accessGrant,
          transport,
          ctx.session.fetch
        )) {
          if (seenInstances.has(instanceId)) {
            continue
          }
          seenInstances.add(instanceId)
          const dataInstance = await loadDataInstance(
            instanceId,
            ctx.session.fetch,
            grantShapeTree(accessGrant),
            descriptionsLang
          )
          dataInstances.push(
            DataInstance.make({
              id: IRI.make(dataInstance.id),
              label: dataInstance.label,
            })
          )
        }
      } else {
        const shapeTree = await loadShapeTree(grantShapeTree(accessGrant), ctx.session.fetch)
        for await (const instanceId of peerInstanceIris(ctx, accessGrant)) {
          if (seenInstances.has(instanceId)) {
            continue
          }
          seenInstances.add(instanceId)
          const node = await peerInstanceNode(ctx, grantStorage(accessGrant), instanceId, shapeTree)
          dataInstances.push(
            DataInstance.make({
              id: IRI.make(instanceId),
              label: labelFromNode(node),
            })
          )
        }
      }
    }
  }

  return dataInstances
}
