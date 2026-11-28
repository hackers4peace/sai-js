import { setTokenAttributes, withSpan } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import type { Span } from '@opentelemetry/api'
import type {
  RepresentationConverter,
  SubjectTokenVerifierInput,
  VerifiedSubject,
} from '@solid/community-server'
import {
  BadRequestHttpError,
  NotImplementedHttpError,
  SubjectTokenVerifier,
  decodeUnverifiedJwt,
  toClientUri,
  trimTrailingSlashes,
  verifyJwtCredential,
} from '@solid/community-server'
import type { JWTVerifyGetKey } from 'jose'
import { decodeProtectedHeader } from 'jose'

import type { VerifiedAccessClaim } from './access-claim.js'
import { verifyAccessClaim } from './access-claim.js'
import { CidIssuerResolver } from './CidIssuerResolver.js'
import type { AccessClaimValidator } from './DelegatedAccessClaimValidator.js'
import { ID_JAG_JWT_TYPE, ID_JAG_TOKEN_TYPE } from './IdJagIssuer.js'
import { isWithinBaseUrl } from './util/url.js'

export interface IdJagSubjectTokenVerifierArgs {
  converter: RepresentationConverter
  trustedIssuers?: Array<string>
  audiencePrefix?: string
  clockTolerance?: number
  fetch?: WhatwgFetch
  claimValidator?: AccessClaimValidator
}

export class IdJagSubjectTokenVerifier extends SubjectTokenVerifier {
  private readonly trustedIssuerSet: Set<string>
  private readonly audiencePrefix?: string
  private readonly skew: number
  private readonly claimValidator?: AccessClaimValidator
  private readonly issuerResolver: CidIssuerResolver

  public constructor(args: IdJagSubjectTokenVerifierArgs) {
    super()
    this.trustedIssuerSet = new Set((args.trustedIssuers ?? []).map(trimTrailingSlashes))
    this.audiencePrefix = args.audiencePrefix
    this.skew = args.clockTolerance ?? 60
    this.claimValidator = args.claimValidator
    this.issuerResolver = new CidIssuerResolver({
      converter: args.converter,
      ...(args.fetch ? { fetch: args.fetch } : {}),
    })
  }

  public async canHandle({ tokenType }: SubjectTokenVerifierInput): Promise<void> {
    if (tokenType !== ID_JAG_TOKEN_TYPE) {
      throw new NotImplementedHttpError(`Unsupported token type ${tokenType}`)
    }
  }

  public async handle(input: SubjectTokenVerifierInput): Promise<VerifiedSubject> {
    return withSpan('sai-lws', 'sai.lws.verify-id-jag', async (span): Promise<VerifiedSubject> => {
      try {
        return await this.verify(input, span)
      } catch (error: unknown) {
        span.setAttribute('sai.lws.error', (error as Error).message)
        throw error
      }
    })
  }

  private async verify(
    { token, audience, resource }: SubjectTokenVerifierInput,
    span: Span
  ): Promise<VerifiedSubject> {
    span.setAttribute('sai.lws.audience', audience)
    setTokenAttributes(span, 'id-jag', token)

    const { typ } = decodeProtectedHeader(token)
    if (typ !== ID_JAG_JWT_TYPE) {
      throw new BadRequestHttpError(`An ID-JAG needs the ${ID_JAG_JWT_TYPE} type.`)
    }

    const claims = decodeUnverifiedJwt(token)
    const { iss, sub, client_id: client } = claims
    if (typeof sub !== 'string' || typeof iss !== 'string' || typeof client !== 'string') {
      throw new BadRequestHttpError(
        'An ID-JAG needs to contain the sub, iss, and client_id claims.'
      )
    }
    if (!/^https?:\/\//u.test(sub) || !/^https?:\/\//u.test(iss)) {
      throw new BadRequestHttpError('The sub and iss claims of an ID-JAG need to be HTTP(S) URIs.')
    }

    const audiences = this.acceptedAudiences(claims.aud, audience)
    if (audiences.length === 0) {
      throw new BadRequestHttpError(`The ID-JAG audience does not include ${audience}.`)
    }

    if (!this.trustedIssuerSet.has(trimTrailingSlashes(iss))) {
      await this.verifySubjectDocument(sub, iss)
    }

    const keySet = (await this.getKeySet(iss)) as unknown as Parameters<
      typeof verifyJwtCredential
    >[1]
    const payload = await verifyJwtCredential(token, keySet, {
      audiences,
      requiredClaims: ['sub', 'iss', 'aud', 'client_id', 'jti'],
      clockTolerance: this.skew,
    })

    let claim: VerifiedAccessClaim | undefined
    if (payload.access !== undefined) {
      claim = await verifyAccessClaim(payload.access, payload['@context'], resource, {
        assignee: sub,
      })
      if (this.claimValidator) {
        try {
          await this.claimValidator.validate({
            subject: sub,
            client,
            access: claim.access,
            context: claim.context,
            storage: claim.storage,
          })
        } catch (error: unknown) {
          span.setAttribute('sai.lws.error', (error as Error).message)
          throw new BadRequestHttpError(`Invalid access claim: ${(error as Error).message}`)
        }
      }
      span.setAttribute('sai.lws.access.storage', claim.storage)
    }
    span.setAttributes({ 'sai.lws.subject_id': sub, 'sai.lws.client_id': client })
    return {
      subject: sub,
      issuer: iss,
      client: toClientUri(client, iss),
      ...(claim ? { access: claim.access, accessContext: claim.context } : {}),
    }
  }

  private acceptedAudiences(aud: unknown, audience: string): Array<string> {
    const values =
      typeof aud === 'string'
        ? [aud]
        : Array.isArray(aud)
          ? aud.filter((value): value is string => typeof value === 'string')
          : []
    return this.audiencePrefix
      ? values.filter((value) => isWithinBaseUrl(value, this.audiencePrefix))
      : values.filter((value) => value === audience)
  }

  protected async verifySubjectDocument(subject: string, issuer: string): Promise<void> {
    return this.issuerResolver.verifySubjectDocument(subject, issuer)
  }

  protected async getKeySet(issuer: string): Promise<JWTVerifyGetKey> {
    return this.issuerResolver.getKeySet(issuer)
  }
}
