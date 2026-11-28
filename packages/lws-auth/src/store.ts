export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export function memoryStore(): KeyValueStore {
  const values = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => values.get(key) as T | undefined,
    set: async (key, value) => {
      values.set(key, value)
    },
    delete: async (key) => {
      values.delete(key)
    },
  }
}

export interface IndexedDbStoreOptions {
  database?: string
  store?: string
}

export function indexedDbStore(options: IndexedDbStoreOptions = {}): KeyValueStore {
  const databaseName = options.database ?? 'sai-lws-auth'
  const storeName = options.store ?? 'key-value'

  let connection: Promise<IDBDatabase> | undefined
  function open(): Promise<IDBDatabase> {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1)
      request.addEventListener('upgradeneeded', () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName)
        }
      })
      request.addEventListener('success', () => resolve(request.result))
      request.addEventListener('error', () =>
        reject(request.error ?? new Error('cannot open IndexedDB'))
      )
    })
    return connection
  }

  async function run<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> {
    const database = await open()
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode)
      const request = action(transaction.objectStore(storeName))
      request.addEventListener('success', () => resolve(request.result))
      request.addEventListener('error', () =>
        reject(request.error ?? new Error('IndexedDB request failed'))
      )
    })
  }

  return {
    async get<T>(key: string): Promise<T | undefined> {
      return (await run('readonly', (store) => store.get(key))) as T | undefined
    },
    async set(key: string, value: unknown): Promise<void> {
      await run<IDBValidKey>('readwrite', (store) => store.put(value, key))
    },
    async delete(key: string): Promise<void> {
      await run<undefined>('readwrite', (store) => store.delete(key))
    },
  }
}
