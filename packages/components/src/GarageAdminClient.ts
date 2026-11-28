export interface GarageBucketKeyPermissions {
  read?: boolean
  write?: boolean
  owner?: boolean
}

export interface GarageBucketInfo {
  id: string
  globalAliases: Array<string>
  keys?: Array<{
    accessKeyId: string
    name: string
    permissions: GarageBucketKeyPermissions
  }>
  [key: string]: unknown
}

export interface GarageKeyInfo {
  accessKeyId: string
  name: string
  secretAccessKey?: string | null
  [key: string]: unknown
}

export interface GarageAdminClientOptions {
  baseUrl: string
  adminToken: string
  fetch?: typeof fetch
}

interface RequestOptions {
  query?: Record<string, string>
  body?: unknown
  tolerate404?: boolean
}

export class GarageAdminClient {
  private readonly baseUrl: string
  private readonly adminToken: string
  private readonly fetch: typeof fetch

  public constructor(options: GarageAdminClientOptions) {
    this.baseUrl = options.baseUrl
    this.adminToken = options.adminToken
    this.fetch = options.fetch ?? fetch
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: RequestOptions = {}
  ): Promise<T> {
    const url = new URL(path, this.baseUrl)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, value)
    }
    const headers: Record<string, string> = { authorization: `Bearer ${this.adminToken}` }
    const hasBody = options.body !== undefined
    if (hasBody) {
      headers['content-type'] = 'application/json'
    }

    const response = await this.fetch(url, {
      method,
      headers,
      body: hasBody ? JSON.stringify(options.body) : undefined,
    })

    if (response.status === 404 && options.tolerate404) {
      return undefined
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(
        `Garage admin ${method} ${path} failed (${response.status}): ${detail.trim()}`
      )
    }

    const text = await response.text()
    return (text ? JSON.parse(text) : undefined) as T
  }

  public async listBuckets(): Promise<Array<GarageBucketInfo>> {
    return this.request<Array<GarageBucketInfo>>('GET', '/v2/ListBuckets')
  }

  public async findBucketByAlias(globalAlias: string): Promise<GarageBucketInfo | undefined> {
    const buckets = await this.listBuckets()
    return buckets.find((bucket) => bucket.globalAliases?.includes(globalAlias))
  }

  public async createBucket(globalAlias: string): Promise<GarageBucketInfo> {
    return this.request<GarageBucketInfo>('POST', '/v2/CreateBucket', {
      body: { globalAlias },
    })
  }

  public async ensureBucket(globalAlias: string): Promise<GarageBucketInfo> {
    const existing = await this.findBucketByAlias(globalAlias)
    if (existing) {
      return existing
    }
    return this.createBucket(globalAlias)
  }

  public async deleteBucket(bucketId: string): Promise<void> {
    await this.request<void>('POST', '/v2/DeleteBucket', {
      query: { id: bucketId },
      tolerate404: true,
    })
  }

  public async listKeys(): Promise<Array<GarageKeyInfo>> {
    const items = await this.request<Array<GarageKeyInfo & { id?: string }>>('GET', '/v2/ListKeys')
    return items.map((item) => ({ ...item, accessKeyId: item.accessKeyId ?? item.id ?? '' }))
  }

  public async findKeyByName(name: string): Promise<GarageKeyInfo | undefined> {
    const keys = await this.listKeys()
    return keys.find((key) => key.name === name)
  }

  public async createKey(name: string): Promise<GarageKeyInfo> {
    return this.request<GarageKeyInfo>('POST', '/v2/CreateKey', { body: { name } })
  }

  public async allowBucketKey(
    bucketId: string,
    accessKeyId: string,
    permissions: GarageBucketKeyPermissions
  ): Promise<GarageBucketInfo> {
    return this.request<GarageBucketInfo>('POST', '/v2/AllowBucketKey', {
      body: { bucketId, accessKeyId, permissions },
    })
  }

  public async deleteKey(accessKeyId: string): Promise<void> {
    await this.request<void>('POST', '/v2/DeleteKey', {
      query: { id: accessKeyId },
      tolerate404: true,
    })
  }
}
