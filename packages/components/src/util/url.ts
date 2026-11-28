export function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/u, '')
}

export function isWithinBaseUrl(candidate: string, baseUrl: string): boolean {
  let url: URL
  let base: URL
  try {
    url = new URL(candidate)
    base = new URL(baseUrl)
  } catch {
    return false
  }
  if (url.origin !== base.origin) {
    return false
  }
  const basePath = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`
  return basePath === '/' || url.pathname === base.pathname || url.pathname.startsWith(basePath)
}

export function isSaiUrl(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith('/.sai/')
  } catch {
    return false
  }
}

export function saiAudience(requestUrl: string): string {
  const parsed = new URL(requestUrl)
  return parsed.pathname.startsWith('/.sai/agents/') ? `${parsed.origin}/` : parsed.href
}
