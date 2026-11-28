import { dataModelContext } from '@janeirodigital/interop-data-model'
import type { RoleData, RoleRegistryData } from '@janeirodigital/interop-data-model'
import {
  INTEROP,
  createResource,
  mintResource,
  putJsonLd,
  withContext,
} from '@janeirodigital/interop-utils'
import type { LanguageMap, WhatwgFetch } from '@janeirodigital/interop-utils'

import type { DataModelDependencies } from './types.ts'

export async function putRole(data: RoleData, fetch: WhatwgFetch): Promise<void> {
  await putJsonLd(data.id, fetch, withContext(dataModelContext, data))
}

export async function createRoleAt(
  data: RoleRegistryData,
  fetch: WhatwgFetch,
  role: RoleData
): Promise<void> {
  const existing = await fetch(role.id, { method: 'HEAD' })
  if (existing.status === 200) {
    return
  }
  await createResource(data.id, role.id, { fetch }, false, withContext(dataModelContext, role))
}

export async function createRole(
  data: RoleRegistryData,
  deps: DataModelDependencies,
  label: LanguageMap,
  members: Array<string>
): Promise<RoleData> {
  const iri = await mintResource(data.id, deps)
  const role: RoleData = { id: iri, label, members, type: [INTEROP.Role] }
  await createRoleAt(data, deps.fetch, role)
  return role
}

export async function updateRole(
  data: RoleRegistryData,
  fetch: WhatwgFetch,
  roleId: string,
  label: LanguageMap,
  members: Array<string>
): Promise<RoleData> {
  const role: RoleData = { id: roleId, label, members, type: [INTEROP.Role] }
  await putRole(role, fetch)
  return role
}

export async function deleteRole(
  data: RoleRegistryData,
  fetch: WhatwgFetch,
  roleId: string
): Promise<void> {
  const { ok } = await fetch(roleId, { method: 'DELETE' })
  if (!ok) {
    throw new Error('failed to delete role')
  }
}
