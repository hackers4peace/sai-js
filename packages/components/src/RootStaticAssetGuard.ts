import { HttpHandler, NotImplementedHttpError, parseForwarded } from '@solid/community-server'
import type { HttpHandlerInput } from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'

export class RootStaticAssetGuard extends HttpHandler {
  protected readonly logger = getLoggerFor(this)
  private readonly baseHost: string

  public constructor(
    private readonly handler: HttpHandler,
    baseUrl: string
  ) {
    super()
    this.baseHost = normalizeHost(new URL(baseUrl).hostname)
  }

  public async canHandle(input: HttpHandlerInput): Promise<void> {
    if (this.isPodRootRequest(input)) {
      this.logger.debug('Not serving the static root asset on a pod subdomain')
      throw new NotImplementedHttpError('The static root asset is only served on the base host')
    }
    return this.handler.canHandle(input)
  }

  public async handle(input: HttpHandlerInput): Promise<void> {
    return this.handler.handle(input)
  }

  private isPodRootRequest({ request }: HttpHandlerInput): boolean {
    const [path] = (request.url ?? '').split('?')
    if (path !== '/') {
      return false
    }
    const { host } = parseForwarded(request.headers)
    const requestHost = normalizeHost((host ?? request.headers.host ?? '').split(':')[0])
    return (
      requestHost.length > 0 &&
      requestHost !== this.baseHost &&
      requestHost.endsWith(`.${this.baseHost}`)
    )
  }
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/u, '')
}
