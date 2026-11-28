import {
  SocialAgentRegistration,
  dataModelContext,
  getAdminGrantIris,
} from '@janeirodigital/interop-data-model'
import type {
  SocialAgentRegistrationData,
  SocialAgentRegistryData,
} from '@janeirodigital/interop-data-model'
const loadSocialAgentRegistration = loader(SocialAgentRegistration.fromJsonLd)

import {
  INTEROP,
  applyPatch,
  deletePatch,
  insertPatch,
  loader,
  createResource,
  withContext,
} from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

export async function loadReciprocalRegistration(
  data: SocialAgentRegistrationData,
  fetch: WhatwgFetch
): Promise<SocialAgentRegistrationData | undefined> {
  if (!data.reciprocalRegistration) {
    return undefined
  }
  return loadSocialAgentRegistration(data.reciprocalRegistration, fetch)
}

export async function createSocialAgentRegistration(
  registry: SocialAgentRegistryData,
  data: SocialAgentRegistrationData,
  fetch: WhatwgFetch
): Promise<void> {
  const doc = withContext(dataModelContext, {
    ...data,
    type: [...new Set([...(data.type ?? []), INTEROP.SocialAgentRegistration])],
  })
  await createResource(registry.id, data.id, { fetch }, true, doc)
}

export async function replaceAdminGrantLinks(
  data: SocialAgentRegistrationData,
  fetch: WhatwgFetch,
  grantIris: Array<string>
): Promise<void> {
  const current = getAdminGrantIris(data)
  const currentSet = new Set(current)
  const targetSet = new Set(grantIris)
  const removed = currentSet.difference(targetSet)
  const added = targetSet.difference(currentSet)
  if (removed.size === 0 && added.size === 0) {
    return
  }

  const sparqlUpdate = [
    ...(removed.size
      ? [
          await deletePatch(
            withContext(dataModelContext, { id: data.id, hasAdminGrant: [...removed] })
          ),
        ]
      : []),
    ...(added.size
      ? [
          await insertPatch(
            withContext(dataModelContext, { id: data.id, hasAdminGrant: [...added] })
          ),
        ]
      : []),
  ].join(';')
  await applyPatch(data.id, fetch, sparqlUpdate)
  data.hasAdminGrant = [...grantIris]
}
