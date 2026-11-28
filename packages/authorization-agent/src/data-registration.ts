import { dataModelContext } from '@janeirodigital/interop-data-model'
import type { DataRegistrationData } from '@janeirodigital/interop-data-model'
import { createResource, withContext } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

export async function createDataRegistration(
  data: DataRegistrationData,
  fetch: WhatwgFetch
): Promise<void> {
  if (!data.partOf) {
    throw new Error(`data registration ${data.id} has no containing data registry (partOf)`)
  }
  await createResource(data.partOf, data.id, { fetch }, true, withContext(dataModelContext, data))
}
