import {
  dataRegistryTemplate,
  registrySetTemplate,
  webIdTemplate,
} from '@janeirodigital/interop-data-model'
import { cssKv } from '@janeirodigital/interop-utils'
import postgres from 'postgres'

import { GarageAdminClient } from '../../GarageAdminClient.js'
import { getSharedEndpointStore } from '../../SessionManager.js'

export interface BootstrapAccountInput {
  accountId: string
  handle: string
  webId: string
  docId: string
  uas: string
  accessRequests: string
  accessGrants: string
  issuer: string
  registrySet: string
  dataRegistry: string
}

export interface ObjectCredentials {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

const ID_DATASET = 'id'

function datasetName(podUrl: string, kind: 'registry' | 'data'): string {
  const url = new URL(podUrl)
  const segment = url.pathname.split('/').filter(Boolean)[0] ?? url.hostname.split('.')[0]
  return `${kind === 'registry' ? 'reg' : 'data'}-${segment}`
}

function fusekiBaseUrl(): string {
  const url = process.env.CSS_FUSEKI_BASE_URL
  if (!url) {
    throw new Error('CSS_FUSEKI_BASE_URL is not set')
  }
  return url.replace(/\/$/, '')
}

async function postTrig(endpoint: string, trig: string): Promise<void> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/trig' },
    body: trig,
  })
  if (!response.ok) {
    throw new Error(`failed POSTing dataset to ${endpoint}: ${response.status}`)
  }
}

async function ensureFusekiDataset(origin: string, name: string): Promise<void> {
  const admin = process.env.CSS_FUSEKI_ADMIN
  const response = await fetch(
    `${origin}/$/datasets?dbType=tdb2&dbName=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      headers: admin ? { Authorization: `Basic ${Buffer.from(admin).toString('base64')}` } : {},
    }
  ).catch(() => undefined)
  if (response && !response.ok) {
    const body = await response.text().catch(() => '')
    if (!body.includes('already exists')) {
      console.warn(`[account] Fuseki dataset ${name} not created: ${response.status} ${body}`)
    }
  }
}

export async function createFusekiDatasets(input: BootstrapAccountInput): Promise<void> {
  const origin = fusekiBaseUrl()
  const names = [
    datasetName(input.registrySet, 'registry'),
    datasetName(input.dataRegistry, 'data'),
    ID_DATASET,
  ]
  for (const name of names) {
    await ensureFusekiDataset(origin, name)
  }
  console.info(`[account] datasets ready for ${input.handle}`)
}

function garageAdminClient(): GarageAdminClient {
  return new GarageAdminClient({
    baseUrl: process.env.CSS_GARAGE_ADMIN_ENDPOINT ?? 'http://garage:3903',
    adminToken: process.env.CSS_GARAGE_ADMIN_TOKEN ?? '',
  })
}

function s3Endpoint(): string {
  const endpoint = process.env.CSS_S3_ENDPOINT
  if (!endpoint) {
    throw new Error('CSS_S3_ENDPOINT is not set')
  }
  return endpoint
}

export async function createObjectBucket(input: BootstrapAccountInput): Promise<ObjectCredentials> {
  const store = await getSharedEndpointStore()
  const existing = await store.findObjectByPodUrl(input.dataRegistry)
  if (existing) {
    return {
      endpoint: existing.endpoint,
      bucket: existing.bucket,
      accessKeyId: existing.accessKeyId,
      secretAccessKey: existing.secretAccessKey,
    }
  }

  const garage = garageAdminClient()
  const bucketName = datasetName(input.dataRegistry, 'data')
  let bucket = await garage.findBucketByAlias(bucketName)
  let createdBucket = false
  if (!bucket) {
    bucket = await garage.createBucket(bucketName)
    createdBucket = true
  }

  let keyId: string | undefined
  try {
    const existingKey = await garage.findKeyByName(bucketName)
    if (existingKey) {
      await garage.deleteKey(existingKey.accessKeyId)
    }
    const key = await garage.createKey(bucketName)
    keyId = key.accessKeyId
    await garage.allowBucketKey(bucket.id, key.accessKeyId, {
      read: true,
      write: true,
      owner: true,
    })
    return {
      endpoint: s3Endpoint(),
      bucket: bucketName,
      accessKeyId: key.accessKeyId,
      secretAccessKey: key.secretAccessKey ?? '',
    }
  } catch (error) {
    if (keyId) {
      await garage.deleteKey(keyId).catch(() => undefined)
    }
    if (createdBucket && bucket) {
      await garage.deleteBucket(bucket.id).catch(() => undefined)
    }
    throw error
  }
}

export async function writeEndpointRecords(
  input: BootstrapAccountInput,
  credentials: ObjectCredentials
): Promise<void> {
  const store = await getSharedEndpointStore()
  const origin = fusekiBaseUrl()
  const registryDataset = datasetName(input.registrySet, 'registry')
  const dataDataset = datasetName(input.dataRegistry, 'data')

  if (!(await store.findSparqlByPodUrl(input.registrySet))) {
    await store.createSparql({
      accountId: input.accountId,
      podUrl: input.registrySet,
      endpoint: `${origin}/${registryDataset}/sparql`,
    })
  }
  if (!(await store.findSparqlByPodUrl(input.dataRegistry))) {
    await store.createSparql({
      accountId: input.accountId,
      podUrl: input.dataRegistry,
      endpoint: `${origin}/${dataDataset}/sparql`,
    })
  }
  if (!(await store.findObjectByPodUrl(input.dataRegistry))) {
    await store.createObject({
      accountId: input.accountId,
      podUrl: input.dataRegistry,
      ...credentials,
    })
  }
  console.info(`[account] endpoint records ready for ${input.handle}`)
}

export async function postBootstrapTriG(input: BootstrapAccountInput): Promise<void> {
  const origin = fusekiBaseUrl()
  const registryDataset = datasetName(input.registrySet, 'registry')
  const dataDataset = datasetName(input.dataRegistry, 'data')

  await postTrig(
    `${origin}/${ID_DATASET}/data`,
    webIdTemplate({
      id: input.webId,
      document: input.docId,
      issuer: input.issuer,
      uas: input.uas,
      accessRequests: input.accessRequests,
      accessGrants: input.accessGrants,
    })
  )
  await postTrig(
    `${origin}/${registryDataset}/data`,
    registrySetTemplate({
      id: input.registrySet,
      webId: input.webId,
      uas: input.uas,
      dataRegistry: input.dataRegistry,
    })
  )
  await postTrig(`${origin}/${dataDataset}/data`, dataRegistryTemplate({ id: input.dataRegistry }))
  console.info(`[account] bootstrap TriG posted for ${input.handle}`)
}

let sqlClient: ReturnType<typeof postgres> | undefined
function getSql(): ReturnType<typeof postgres> {
  if (!sqlClient) {
    const connectionString = process.env.CSS_POSTGRES_CONNECTION_STRING
    if (!connectionString) {
      throw new Error('CSS_POSTGRES_CONNECTION_STRING is not set')
    }
    sqlClient = postgres(connectionString, {
      connection: { options: '-c client_min_messages=warning' },
    })
  }
  return sqlClient
}

export async function writeAccountRecords(input: BootstrapAccountInput): Promise<void> {
  const sql = getSql()
  const key = cssKv.accountData(input.accountId)
  const rows = await sql`SELECT value FROM key_value WHERE key = ${key}`
  if (rows.length === 0) {
    throw new Error(`account ${input.accountId} does not exist`)
  }
  const accountData = JSON.parse(rows[0].value)
  if (Object.keys(accountData['**webIdLink**'] ?? {}).length > 0) {
    return
  }

  const ids = {
    pod: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    webId: crypto.randomUUID(),
  }
  accountData['**pod**'] = {
    [ids.pod]: {
      baseUrl: input.dataRegistry,
      accountId: input.accountId,
      id: ids.pod,
      '**owner**': {
        [ids.owner]: {
          webId: input.webId,
          visible: true,
          podId: ids.pod,
          id: ids.owner,
        },
      },
    },
  }
  accountData['**webIdLink**'] = {
    [ids.webId]: {
      webId: input.webId,
      accountId: input.accountId,
      id: ids.webId,
    },
  }

  const record = {
    [key]: accountData,
    [cssKv.webIdLink(ids.webId)]: [input.accountId],
    [cssKv.webIdLinkByWebId(input.webId)]: [input.accountId],
    [cssKv.owner(ids.owner)]: [input.accountId],
    [cssKv.pod(ids.pod)]: [input.accountId],
    [cssKv.podByBaseUrl(input.dataRegistry)]: [input.accountId],
  }
  const entries = Object.entries(record).map(([entryKey, value]) => ({
    key: entryKey,
    value: JSON.stringify(value),
  }))
  await sql`
    INSERT INTO key_value ${sql(entries as any)}
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `
  console.info(`[account] account records ready for ${input.handle}`)
}
