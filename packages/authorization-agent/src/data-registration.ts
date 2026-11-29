import { dataModelContext } from '@hackers4peace/sai-data-model'
import type { DataRegistrationData } from '@hackers4peace/sai-data-model'
import { createResource, withContext } from '@hackers4peace/sai-utils'
import type { WhatwgFetch } from '@hackers4peace/sai-utils'

export async function createDataRegistration(
  data: DataRegistrationData,
  fetch: WhatwgFetch
): Promise<void> {
  if (!data.partOf) {
    throw new Error(`data registration ${data.id} has no containing data registry (partOf)`)
  }
  await createResource(data.partOf, data.id, { fetch }, true, withContext(dataModelContext, data))
}
