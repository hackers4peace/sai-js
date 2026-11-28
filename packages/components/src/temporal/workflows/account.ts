import { proxyActivities } from '@temporalio/workflow'

import type { BootstrapAccountInput, ObjectCredentials } from '../activities/account.js'
import type * as accountActivities from '../activities/account.js'

const {
  createFusekiDatasets,
  createObjectBucket,
  writeEndpointRecords,
  postBootstrapTriG,
  writeAccountRecords,
} = proxyActivities<typeof accountActivities>({
  startToCloseTimeout: '2 minutes',
})

export async function bootstrapAccount(input: BootstrapAccountInput): Promise<void> {
  await createFusekiDatasets(input)
  const credentials: ObjectCredentials = await createObjectBucket(input)
  await writeEndpointRecords(input, credentials)
  await postBootstrapTriG(input)
  await writeAccountRecords(input)
}
