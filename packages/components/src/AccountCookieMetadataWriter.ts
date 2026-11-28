import { MetadataWriter, addHeader } from '@solid/community-server'
import type { MetadataWriterInput } from '@solid/community-server'
import { DataFactory } from 'n3'

const ACCOUNT_COOKIE = DataFactory.namedNode('urn:npm:solid:community-server:http:accountCookie')
const ACCOUNT_COOKIE_EXPIRATION = DataFactory.namedNode(
  'urn:npm:solid:community-server:http:accountCookieExpiration'
)

export class AccountCookieMetadataWriter extends MetadataWriter {
  public constructor(private readonly cookieName: string) {
    super()
  }

  public async handle({ response, metadata }: MetadataWriterInput): Promise<void> {
    const value = metadata.get(ACCOUNT_COOKIE)?.value
    if (!value) {
      return
    }
    const expiration = metadata.get(ACCOUNT_COOKIE_EXPIRATION)?.value
    const expires = typeof expiration === 'string' ? new Date(expiration) : undefined
    const attributes = ['Path=/', 'SameSite=None', 'Secure']
    if (expires) {
      attributes.push(`Expires=${expires.toUTCString()}`)
    }
    addHeader(
      response,
      'Set-Cookie',
      `${this.cookieName}=${encodeURIComponent(value)}; ${attributes.join('; ')}`
    )
  }
}
