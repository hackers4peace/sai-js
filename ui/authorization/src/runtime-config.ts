export interface RuntimeConfig {
  backendBaseUrl: string
  vapidPublicKey: string
  languages: Array<string>
  idOrigin: string
  dataOrigin: string
  otlpBaseUrl: string
}

let cachedConfig: RuntimeConfig | null = null

export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (cachedConfig) {
    return cachedConfig
  }

  try {
    const baseUrl = import.meta.env.BASE_URL || '/'
    const response = await fetch(`${baseUrl}config.json`)

    if (!response.ok) {
      throw new Error(`Failed to load config: ${response.status}`)
    }

    cachedConfig = await response.json()
    return cachedConfig!
  } catch (error) {
    console.error('Failed to load runtime config:', error)
    throw new Error('Failed to load runtime config', { cause: error })
  }
}

export function getRuntimeConfig(): RuntimeConfig {
  if (!cachedConfig) {
    throw new Error('Runtime config not loaded. Call loadRuntimeConfig() first.')
  }
  return cachedConfig
}
