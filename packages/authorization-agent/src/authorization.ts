import type {
  AccessNeedGroupData,
  AuthorizationRegistryData,
  AuthorizationStructure,
  DataAuthorizationData,
  DataInstanceData,
  FinalDataAuthorizationData,
  RoleData,
} from '@janeirodigital/interop-data-model'
export type {
  AuthorizationStructure,
  DataAuthorizationStructure,
} from '@janeirodigital/interop-data-model'
import { DataAuthorization } from '@janeirodigital/interop-data-model'
import { INTEROP, createResource, mintResource } from '@janeirodigital/interop-utils'
import type { LanguageMap, WhatwgFetch } from '@janeirodigital/interop-utils'

import {
  getDataAuthorization as getDataAuthorizationFromSparql,
  listContained,
  localSparqlTransport,
} from './sparql.ts'
import type { DataModelDependencies } from './types.ts'

export type NestedDataAuthorizationData = DataAuthorizationData & {
  children?: Array<DataAuthorizationData>
}

interface BaseAuthorization {
  grantee: string
  hasAccessNeedGroup?: string
}

export interface GrantedAuthorization extends BaseAuthorization {
  dataAuthorizations: Array<DataAuthorizationData>
  granted: true
}

export interface DeniedAuthorization extends BaseAuthorization {
  dataAuthorizations?: never
  granted: false
}

export type AccessAuthorizationStructure = GrantedAuthorization | DeniedAuthorization

export interface AgentWithAccess {
  agent: string
  dataAuthorization: string
  accessMode: Array<string>
}

export interface RoleWithAccess {
  role: string
  label?: LanguageMap
  members: Array<string>
  dataAuthorization: string
  accessMode: Array<string>
}

export interface WhoHasAccess {
  agents: Array<AgentWithAccess>
  roles: Array<RoleWithAccess>
}

export interface RoleFacts {
  label?: LanguageMap
  members: ReadonlyArray<string>
}

export interface ScopeFacts {
  roles: ReadonlyMap<string, RoleFacts>
  authorizations: ReadonlyMap<string, DataAuthorizationData>
}

export const EMPTY_SCOPE_FACTS: ScopeFacts = {
  roles: new Map(),
  authorizations: new Map(),
}

export function scopeFacts(
  roles: ReadonlyArray<RoleData | undefined>,
  authorizations: ReadonlyArray<DataAuthorizationData>
): ScopeFacts {
  const byRole = new Map<string, RoleFacts>()
  for (const role of roles) {
    if (!role?.id) {
      continue
    }
    byRole.set(role.id, { label: role.label, members: role.members ?? [] })
  }
  const byIri = new Map<string, DataAuthorizationData>()
  for (const authorization of authorizations) {
    if (authorization.id) {
      byIri.set(authorization.id, authorization)
    }
  }
  return { roles: byRole, authorizations: byIri }
}

export type DataInstanceFacts = Pick<DataInstanceData, 'id' | 'shapeTreeIri' | 'dataRegistration'>

export function matchesScope(
  authorization: DataAuthorizationData,
  resource: DataInstanceFacts,
  ownerWebId: string,
  facts: ScopeFacts = EMPTY_SCOPE_FACTS,
  seen: ReadonlySet<string> = new Set()
): boolean {
  switch (authorization.scopeOfAuthorization) {
    case INTEROP.All:
      return true
    case INTEROP.AllFromAgent:
      return authorization.dataOwner === ownerWebId
    case INTEROP.AllFromRegistry:
      return authorization.hasDataRegistration === resource.dataRegistration?.id
    case INTEROP.SelectedFromRegistry:
      return (
        authorization.hasDataRegistration === resource.dataRegistration?.id &&
        (authorization.hasDataInstance ?? []).includes(resource.id)
      )
    case INTEROP.AllFromRole: {
      const role = authorization.dataOwner ? facts.roles.get(authorization.dataOwner) : undefined
      return role ? role.members.includes(ownerWebId) : false
    }
    case INTEROP.Inherited: {
      const parentIri = authorization.inheritsFromAuthorization
      if (!parentIri || seen.has(parentIri)) {
        return false
      }
      const parent = facts.authorizations.get(parentIri)
      if (!parent) {
        return false
      }
      return matchesScope(parent, resource, ownerWebId, facts, new Set([...seen, parentIri]))
    }
    default:
      throw new Error(
        `encountered incorrect Data Authorization with scope:${authorization.scopeOfAuthorization}`
      )
  }
}

export function accessForResource(
  authorizations: ReadonlyArray<DataAuthorizationData>,
  resource: DataInstanceFacts,
  ownerWebId: string,
  facts: ScopeFacts = EMPTY_SCOPE_FACTS
): WhoHasAccess {
  const agents = new Map<string, AgentWithAccess>()
  const roles = new Map<string, RoleWithAccess>()
  for (const authorization of authorizations) {
    if (authorization.registeredShapeTree !== resource.shapeTreeIri) {
      continue
    }
    if (!matchesScope(authorization, resource, ownerWebId, facts)) {
      continue
    }
    const role = facts.roles.get(authorization.grantee)
    const accessMode = authorization.accessMode ?? []
    if (role) {
      const existing = roles.get(authorization.grantee)
      if (existing) {
        existing.accessMode = [...new Set([...existing.accessMode, ...accessMode])]
        existing.members = [...new Set([...existing.members, ...role.members])]
        continue
      }
      roles.set(authorization.grantee, {
        role: authorization.grantee,
        label: role.label,
        members: [...role.members],
        dataAuthorization: authorization.id!,
        accessMode: [...accessMode],
      })
      continue
    }
    const existing = agents.get(authorization.grantee)
    if (existing) {
      existing.accessMode = [...new Set([...existing.accessMode, ...accessMode])]
      continue
    }
    agents.set(authorization.grantee, {
      agent: authorization.grantee,
      dataAuthorization: authorization.id!,
      accessMode: [...accessMode],
    })
  }
  return { agents: [...agents.values()], roles: [...roles.values()] }
}

export function buildNestedDataAuthorizations(
  structure: AuthorizationStructure,
  accessNeedGroup: AccessNeedGroupData,
  grantedBy: string
): Array<NestedDataAuthorizationData> {
  const structuredDataAuthorizations = (structure.dataAuthorizations ?? []).map(
    (dataAuthorization) => {
      const accessNeed = accessNeedGroup.accessNeeds
        .flatMap((need) => [need, ...(need.children ?? [])])
        .find((need) => need.id === dataAuthorization.accessNeed)
      if (!accessNeed) {
        throw new Error(`missing access need: ${dataAuthorization.accessNeed}`)
      }
      const saiReady: DataAuthorizationData = {
        type: [INTEROP.DataAuthorization],
        satisfiesAccessNeed: accessNeed.id,
        grantee: structure.grantee,
        grantedBy,
        registeredShapeTree: accessNeed.registeredShapeTree,
        scopeOfAuthorization: dataAuthorization.scopeOfAuthorization,
        accessMode: accessNeed.accessMode,
      }
      if (
        saiReady.scopeOfAuthorization !== INTEROP.All &&
        saiReady.scopeOfAuthorization !== INTEROP.Inherited
      ) {
        saiReady.dataOwner = dataAuthorization.dataOwner
      }
      if (saiReady.scopeOfAuthorization === INTEROP.AllFromRegistry) {
        saiReady.hasDataRegistration = dataAuthorization.hasDataRegistration
      } else if (saiReady.scopeOfAuthorization === INTEROP.SelectedFromRegistry) {
        saiReady.hasDataRegistration = dataAuthorization.hasDataRegistration
        saiReady.hasDataInstance = dataAuthorization.hasDataInstance
      }
      return saiReady
    }
  )
  const parents: Array<NestedDataAuthorizationData> = []
  const children: Array<DataAuthorizationData> = []
  for (const structuredDataAuthorization of structuredDataAuthorizations) {
    if (structuredDataAuthorization.scopeOfAuthorization === INTEROP.Inherited) {
      children.push(structuredDataAuthorization)
    } else {
      parents.push(structuredDataAuthorization)
    }
  }
  return parents.map((parentDataAuthorization) => {
    const inheritingDataAuthorizations = children.flatMap((childDataAuthorization) => {
      const accessNeed = accessNeedGroup.accessNeeds
        .flatMap((need) => [need, ...(need.children ?? [])])
        .find((need) => need.id === childDataAuthorization.satisfiesAccessNeed)!

      return accessNeed.inheritsFromNeed === parentDataAuthorization.satisfiesAccessNeed
        ? [{ ...childDataAuthorization, dataOwner: parentDataAuthorization.dataOwner }]
        : []
    })
    if (inheritingDataAuthorizations.length) {
      return { ...parentDataAuthorization, children: inheritingDataAuthorizations }
    }
    return parentDataAuthorization
  })
}

export async function generateDataAuthorizations(
  dataAuthorizations: Array<NestedDataAuthorizationData>,
  grantedBy: string,
  authorizationRegistry: AuthorizationRegistryData,
  deps: DataModelDependencies
): Promise<Array<FinalDataAuthorizationData>> {
  const validDataAuthorizations = dataAuthorizations.filter(
    (dataAuthorization) => dataAuthorization.dataOwner !== dataAuthorization.grantee
  )

  const result: Array<FinalDataAuthorizationData> = []
  for (const dataAuthorization of validDataAuthorizations) {
    const dataAuthorizationIri = await mintResource(authorizationRegistry.id, deps)
    const children: Array<FinalDataAuthorizationData> = []
    if (dataAuthorization.children) {
      for (const childDataAuthorization of dataAuthorization.children) {
        const childDataAuthorizationIri = await mintResource(authorizationRegistry.id, deps)
        children.push({
          ...childDataAuthorization,
          id: childDataAuthorizationIri,
          inheritsFromAuthorization: dataAuthorizationIri,
          grantedBy,
        })
      }
    }
    result.push(
      {
        ...dataAuthorization,
        id: dataAuthorizationIri,
        hasInheritingAuthorization: children.map((child) => child.id),
        grantedBy,
      },
      ...children
    )
  }
  return result
}

export async function replaceDataAuthorizationsForGrantee(
  registry: AuthorizationRegistryData,
  existingDataAuthorizations: Array<DataAuthorizationData>,
  irisToKeep: Array<string>,
  fetch: WhatwgFetch
): Promise<void> {
  const keep = new Set(irisToKeep)
  for (const dataAuthorization of existingDataAuthorizations) {
    if (keep.has(dataAuthorization.id!)) {
      for (const child of dataAuthorization.hasInheritingAuthorization ?? []) {
        keep.add(child)
      }
    }
  }
  const irisToDelete = new Set(
    existingDataAuthorizations.flatMap((da) => [da.id!, ...(da.hasInheritingAuthorization ?? [])])
  ).difference(keep)
  for (const iri of irisToDelete) {
    const response = await fetch(iri, { method: 'DELETE' })
    if (!response.ok) {
      throw new Error(`failed to delete data authorization: ${response.status}`)
    }
  }
}

export async function storeDataAuthorizations(
  dataAuthorizations: Array<FinalDataAuthorizationData>,
  authorizationRegistry: AuthorizationRegistryData,
  deps: DataModelDependencies
): Promise<void> {
  const childrenByParent = new Map<string, Array<FinalDataAuthorizationData>>()
  for (const dataAuthorization of dataAuthorizations) {
    if (!dataAuthorization.inheritsFromAuthorization) {
      continue
    }
    const siblings = childrenByParent.get(dataAuthorization.inheritsFromAuthorization) ?? []
    siblings.push(dataAuthorization)
    childrenByParent.set(dataAuthorization.inheritsFromAuthorization, siblings)
  }
  for (const dataAuthorization of dataAuthorizations) {
    const children = childrenByParent.get(dataAuthorization.id)
    if (children && dataAuthorization.hasInheritingAuthorization?.length === 0) {
      dataAuthorization.hasInheritingAuthorization = children.map((child) => child.id)
    }
  }
  for (const dataAuthorization of dataAuthorizations) {
    const existing = await deps.fetch(dataAuthorization.id, { method: 'HEAD' })
    if (existing.status === 200) {
      continue
    }
    await createResource(
      authorizationRegistry.id,
      dataAuthorization.id,
      deps,
      false,
      DataAuthorization.toJsonLd(dataAuthorization)
    )
  }
}

export async function generateAuthorization(
  authorization: AccessAuthorizationStructure,
  grantedBy: string,
  authorizationRegistry: AuthorizationRegistryData,
  deps: DataModelDependencies,
  extendIfExists: boolean,
  sparqlEndpoint: string
): Promise<Array<FinalDataAuthorizationData>> {
  if (extendIfExists && !authorization.granted) {
    throw new Error('Previous denied authorizations can not be extended')
  }

  const transport = localSparqlTransport(sparqlEndpoint)
  const containedIris = await listContained(transport, authorizationRegistry.id)
  const contained = await Promise.all(
    containedIris.map((iri) => getDataAuthorizationFromSparql(transport, iri))
  )
  const existingDataAuthorizations = contained
    .filter((da) => da.type.includes(INTEROP.DataAuthorization))
    .filter((da) => da.grantee === authorization.grantee)

  const dataAuthorizationsToReuse: Array<string> = []
  if (extendIfExists && authorization.granted) {
    dataAuthorizationsToReuse.push(...existingDataAuthorizations.map((da) => da.id!))

    for (const existingDataAuthorization of existingDataAuthorizations) {
      const matchingDataAuthorization = authorization.dataAuthorizations.find(
        (da) => existingDataAuthorization.hasDataRegistration === da.hasDataRegistration
      )
      if (matchingDataAuthorization) {
        if (matchingDataAuthorization.scopeOfAuthorization !== INTEROP.SelectedFromRegistry) {
          throw new Error(`unexpected scope: ${matchingDataAuthorization.scopeOfAuthorization}`)
        }

        matchingDataAuthorization.hasDataInstance = [
          ...(matchingDataAuthorization.hasDataInstance ?? []),
          ...(existingDataAuthorization.hasDataInstance ?? []),
        ]

        const irisToExclude = [
          existingDataAuthorization.id!,
          ...(existingDataAuthorization.hasInheritingAuthorization ?? []),
        ]
        for (const iri of irisToExclude) {
          const index = dataAuthorizationsToReuse.indexOf(iri)
          if (index !== -1) {
            dataAuthorizationsToReuse.splice(index, 1)
          }
        }
      }
    }
  }

  let dataAuthorizations: Array<FinalDataAuthorizationData> = []
  if (authorization.granted) {
    dataAuthorizations = await generateDataAuthorizations(
      authorization.dataAuthorizations,
      grantedBy,
      authorizationRegistry,
      deps
    )

    for (const dataAuthorization of dataAuthorizations) {
      await createResource(
        authorizationRegistry.id,
        dataAuthorization.id,
        deps,
        false,
        DataAuthorization.toJsonLd(dataAuthorization)
      )
    }

    await replaceDataAuthorizationsForGrantee(
      authorizationRegistry,
      existingDataAuthorizations,
      dataAuthorizationsToReuse,
      deps.fetch
    )
  } else {
    await replaceDataAuthorizationsForGrantee(
      authorizationRegistry,
      existingDataAuthorizations,
      [],
      deps.fetch
    )
  }

  return dataAuthorizations
}
