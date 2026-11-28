import {
  ODRL_ID_JAG_CONTEXT,
  SAI,
  SAI_IMPERSONATE_PARAM,
  descriptionHasStorageType,
  fetchLwsStorageDescription,
  setBodyAttribute,
  setTokenAttributes,
} from '@janeirodigital/interop-utils'
import { SpanStatusCode } from '@opentelemetry/api'
import type { Span } from '@opentelemetry/api'
import {
  APPLICATION_X_WWW_FORM_URLENCODED,
  HttpHandler,
  NotImplementedHttpError,
  TOKEN_TYPE_ACCESS_TOKEN,
  parseContentType,
  readableToString,
  verifyDpopProof,
} from '@solid/community-server'
import type {
  HttpHandlerInput,
  HttpRequest,
  HttpResponse,
  SubjectTokenVerifier,
} from '@solid/community-server'
import { getLoggerFor } from 'global-logger-factory'

import type { VerifiedAccessClaim } from './access-claim.js'
import { rewriteAccessClaim, setAccessClaimAssignee, verifyAccessClaim } from './access-claim.js'
import type { AdminImpersonationRequestAuthority } from './AdminImpersonationAuthority.js'
import { AdminImpersonationDenied } from './AdminImpersonationAuthority.js'
import type { AccessClaimValidator } from './DelegatedAccessClaimValidator.js'
import { ID_JAG_TOKEN_TYPE } from './IdJagIssuer.js'
import type { IdJagIssuer } from './IdJagIssuer.js'
import { sharedTracer } from './tracing/otel-state.js'
import { isWithinBaseUrl } from './util/url.js'

export const ID_JAG_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange'

class OAuthError extends Error {
  public readonly error: string

  public constructor(error: string, description: string) {
    super(description)
    this.error = error
  }
}

export interface IdJagTokenHandlerArgs {
  issuer: IdJagIssuer
  verifier: SubjectTokenVerifier
  storageOrigins: Array<string>
  authorizationServerOrigins?: Array<string>
  claimValidator?: AccessClaimValidator
  adminImpersonationScope?: string
  adminImpersonationAuthority?: AdminImpersonationRequestAuthority
  tokenPath?: string
}

export class IdJagTokenHandler extends HttpHandler {
  protected readonly logger = getLoggerFor(this)

  private readonly issuer: IdJagIssuer
  private readonly verifier: SubjectTokenVerifier
  private readonly storageOrigins: Array<string>
  private readonly authorizationServerOrigins: Array<string>
  private readonly tokenEndpoint: string
  private readonly claimValidator?: AccessClaimValidator
  private readonly adminImpersonationScope?: string
  private readonly adminImpersonationAuthority?: AdminImpersonationRequestAuthority
  private readonly deriving = new Set<string>()

  public constructor(args: IdJagTokenHandlerArgs) {
    super()
    this.issuer = args.issuer
    this.verifier = args.verifier
    this.storageOrigins = args.storageOrigins
    this.authorizationServerOrigins = args.authorizationServerOrigins ?? []
    this.tokenEndpoint = new URL(args.tokenPath ?? '.well-known/lws/token', args.issuer.issuer).href
    this.claimValidator = args.claimValidator
    this.adminImpersonationScope = args.adminImpersonationScope
    this.adminImpersonationAuthority = args.adminImpersonationAuthority
  }

  public async handle({ request, response }: HttpHandlerInput): Promise<void> {
    const span = sharedTracer('sai-lws').startSpan('sai.lws.issue-id-jag')
    try {
      const body = await this.exchange(request, span)
      this.writeJson(response, 200, body)
    } catch (error: unknown) {
      if (error instanceof OAuthError) {
        span.setAttribute('sai.lws.error', error.error)
        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
        this.logger.warn(`Rejected ID-JAG request: ${error.message}`)
        this.writeJson(response, 400, { error: error.error, error_description: error.message })
        return
      }
      span.recordException(error as Error)
      span.setStatus({ code: SpanStatusCode.ERROR })
      throw error
    } finally {
      span.end()
    }
  }

  protected async exchange(request: HttpRequest, span: Span): Promise<Record<string, unknown>> {
    const contentType = request.headers['content-type']
    if (!contentType || parseContentType(contentType).value !== APPLICATION_X_WWW_FORM_URLENCODED) {
      throw new OAuthError(
        'invalid_request',
        `Token requests need to use ${APPLICATION_X_WWW_FORM_URLENCODED}.`
      )
    }

    const proofKeyThumbprint = await this.verifyProof(request)
    const params = new URLSearchParams(await readableToString(request))
    setBodyAttribute(span, 'sai.lws.request.body', params.toString())

    const grantType = this.getParameter(params, 'grant_type')
    if (grantType !== ID_JAG_GRANT_TYPE) {
      throw new OAuthError(
        'unsupported_grant_type',
        `Only the ${ID_JAG_GRANT_TYPE} grant type is supported.`
      )
    }
    const requestedTokenType = this.getParameter(params, 'requested_token_type')
    if (requestedTokenType !== ID_JAG_TOKEN_TYPE) {
      throw new OAuthError(
        'invalid_request',
        `Only ${ID_JAG_TOKEN_TYPE} can be requested at this endpoint.`
      )
    }

    const audience = this.getParameter(params, 'audience')
    const subjectToken = this.getParameter(params, 'subject_token')
    const subjectTokenType = this.getParameter(params, 'subject_token_type')
    if (subjectTokenType !== ID_JAG_TOKEN_TYPE && subjectTokenType !== TOKEN_TYPE_ACCESS_TOKEN) {
      throw new OAuthError(
        'invalid_request',
        `Only ${TOKEN_TYPE_ACCESS_TOKEN} and ${ID_JAG_TOKEN_TYPE} subject tokens are supported.`
      )
    }
    const resource = params.get('resource') || undefined
    const access = await this.accessClaim(params)

    span.setAttributes({
      'sai.lws.grant_type': grantType,
      'sai.lws.requested_token_type': requestedTokenType,
      'sai.lws.subject_token_type': subjectTokenType,
      'sai.lws.audience': audience,
    })
    if (resource) {
      span.setAttribute('sai.lws.resource', resource)
    }
    if (access) {
      span.setAttribute('sai.lws.access.storage', access.storage)
    }
    if (proofKeyThumbprint) {
      span.setAttribute('sai.lws.dpop_proof', true)
    }
    setTokenAttributes(span, 'subject', subjectToken)

    await this.verifyAudience(audience)

    let subject
    try {
      subject = await this.verifier.handleSafe({
        token: subjectToken,
        tokenType: subjectTokenType,
        audience: this.issuer.issuer,
        proofKeyThumbprint,
        resource,
      })
    } catch (error: unknown) {
      if (NotImplementedHttpError.isInstance(error)) {
        throw new OAuthError('invalid_request', `Unsupported subject token: ${error.message}`)
      }
      throw new OAuthError('invalid_request', `Invalid subject token: ${(error as Error).message}`)
    }

    span.setAttribute('sai.lws.client_id', subject.client)
    span.setAttribute('sai.lws.subject_id', subject.subject)
    span.setAttribute('sai.lws.subject_issuer', subject.issuer)

    const requestedScope = new Set((params.get('scope') ?? '').split(/\s+/u).filter(Boolean))
    const impersonationRequested =
      this.adminImpersonationScope !== undefined && requestedScope.has(this.adminImpersonationScope)
    if (impersonationRequested) {
      this.assertImpersonationRequest({ resource, subjectTokenType, access, subject, span })
    }

    let derivedAccess: VerifiedAccessClaim | undefined
    if (
      !impersonationRequested &&
      access === undefined &&
      subjectTokenType !== ID_JAG_TOKEN_TYPE &&
      resource !== undefined &&
      !(await this.isRegistryStorage(resource)) &&
      !this.deriving.has(resource)
    ) {
      this.deriving.add(resource)
      try {
        derivedAccess = await this.claimValidator?.find?.({
          subject: subject.subject,
          client: subject.client,
          storage: resource,
          forStorage: this.matchesOrigin(this.storageOrigins, audience),
        })
      } catch (error: unknown) {
        this.logger.warn(
          `could not derive an access claim for ${resource}: ${(error as Error).message}`
        )
        span.setAttribute('sai.lws.access.derivation_error', (error as Error).message)
      } finally {
        this.deriving.delete(resource)
      }
      if (derivedAccess) {
        span.setAttribute('sai.lws.access.derived', true)
        span.setAttribute('sai.lws.access.storage', derivedAccess.storage)
      }
    }

    let issuedSubject = subject.subject
    let issuedClient = subject.client
    let issuedAccess = access ?? derivedAccess

    if (impersonationRequested) {
      const org = this.impersonationOrg(params)
      let claim: VerifiedAccessClaim
      try {
        claim = await this.adminImpersonationAuthority.authorize({
          org,
          subject: subject.subject,
          client: subject.client,
          storage: resource,
        })
      } catch (error: unknown) {
        if (AdminImpersonationDenied.isInstance(error)) {
          throw new OAuthError('invalid_grant', error.message)
        }
        throw error
      }
      span.setAttribute('sai.lws.impersonation', true)
      span.setAttribute('sai.lws.impersonation.org', org)
      issuedSubject = org
      issuedClient = this.issuer.issuer
      issuedAccess = {
        ...claim,
        access: setAccessClaimAssignee(claim.access, org),
        assigners: [],
        assignees: [org],
      }
    } else if (subjectTokenType === ID_JAG_TOKEN_TYPE) {
      if (access !== undefined) {
        throw new OAuthError(
          'invalid_request',
          'An ID-JAG subject token cannot be combined with a request access claim.'
        )
      }
      if (subject.access === undefined || typeof subject.accessContext !== 'string') {
        throw new OAuthError(
          'invalid_request',
          'An ID-JAG subject token needs an ODRL access claim.'
        )
      }
      const incoming = await this.incomingClaim(
        subject.access,
        subject.accessContext,
        resource,
        subject.subject
      )
      let assigner = incoming.assigners[0]

      if (this.claimValidator) {
        try {
          const validated = await this.claimValidator.validate({
            ...(assigner ? { assigner } : {}),
            subject: subject.subject,
            client: subject.client,
            access: incoming.access,
            context: incoming.context,
            storage: incoming.storage,
          })
          assigner = validated ?? assigner
        } catch (error: unknown) {
          throw new OAuthError(
            'invalid_grant',
            `Invalid delegated access claim: ${(error as Error).message}`
          )
        }
      }

      issuedSubject = this.visibleSubject(incoming, assigner, subject.subject, subject.client)

      issuedClient = this.issuer.issuer

      issuedAccess = {
        ...incoming,
        access: rewriteAccessClaim(incoming.access, issuedSubject),
        assigners: [],
        assignees: [issuedSubject],
      }
      span.setAttribute('sai.lws.impersonation', true)
    } else if (issuedAccess) {
      if (resource !== undefined && resource !== issuedAccess.storage) {
        throw new OAuthError(
          'invalid_target',
          `The access claim is for ${issuedAccess.storage}, not the requested resource ${resource}.`
        )
      }
      this.verifyClaimIdentity(issuedAccess, subject.subject, subject.client)
      if (access !== undefined && this.claimValidator) {
        await this.validateClaim(issuedAccess, subject.subject, subject.client)
      }
      issuedAccess = {
        ...issuedAccess,
        access: setAccessClaimAssignee(issuedAccess.access, issuedSubject),
        assigners: [],
        assignees: [issuedSubject],
      }
    }

    const idJag = await this.issuer.issue(
      issuedSubject,
      issuedClient,
      audience,
      issuedAccess
        ? {
            access: issuedAccess.access,
            context: issuedAccess.context,
          }
        : undefined
    )
    setTokenAttributes(span, 'id-jag', idJag)

    this.logger.info(
      `Issued an ID-JAG for ${audience} to ${issuedSubject} using client ${issuedClient}`
    )
    return {
      issued_token_type: ID_JAG_TOKEN_TYPE,
      access_token: idJag,
      token_type: 'N_A',
      expires_in: this.issuer.lifetime,
    }
  }

  private assertImpersonationRequest(input: {
    resource: string | undefined
    subjectTokenType: string
    access: VerifiedAccessClaim | undefined
    subject: { access?: unknown }
    span: Span
  }): void {
    if (!this.adminImpersonationAuthority) {
      throw new OAuthError('invalid_request', 'Admin impersonation is not enabled on this server.')
    }
    if (input.resource === undefined) {
      throw new OAuthError(
        'invalid_request',
        'Admin impersonation needs a resource (the peer storage).'
      )
    }
    if (input.subjectTokenType !== ID_JAG_TOKEN_TYPE) {
      throw new OAuthError('invalid_request', 'Admin impersonation needs an ID-JAG subject token.')
    }
    if (input.access !== undefined) {
      throw new OAuthError(
        'invalid_request',
        'Admin impersonation cannot be combined with a request access claim.'
      )
    }
    if (input.subject.access !== undefined) {
      throw new OAuthError('invalid_request', 'The admin ID-JAG must not carry an access claim.')
    }
    input.span.setAttribute('sai.lws.admin_impersonation', true)
  }

  private impersonationOrg(params: URLSearchParams): string {
    const org = params.get(SAI_IMPERSONATE_PARAM)
    if (!org) {
      throw new OAuthError(
        'invalid_request',
        `Admin impersonation needs the "${SAI_IMPERSONATE_PARAM}" parameter.`
      )
    }
    let url: URL
    try {
      url = new URL(org)
    } catch {
      throw new OAuthError('invalid_request', `The impersonated agent ${org} is not a WebID.`)
    }
    if (url.protocol !== 'https:') {
      throw new OAuthError(
        'invalid_request',
        `The impersonated agent ${org} is not an https WebID.`
      )
    }
    return org
  }

  private async incomingClaim(
    access: unknown,
    context: string,
    resource: string | undefined,
    subject: string
  ): Promise<VerifiedAccessClaim> {
    try {
      return await verifyAccessClaim(access, context, resource, { assignee: subject })
    } catch (error: unknown) {
      throw new OAuthError('invalid_request', (error as Error).message)
    }
  }

  private visibleSubject(
    claim: VerifiedAccessClaim,
    assigner: string | undefined,
    subject: string,
    client: string
  ): string {
    if (claim.assigners.length > 1) {
      throw new OAuthError('invalid_request', 'An ID-JAG access claim needs at most one assigner.')
    }
    if (claim.assigners.length === 1 && assigner && claim.assigners[0] !== assigner) {
      throw new OAuthError(
        'invalid_request',
        'The access claim assigner does not match the backing grant.'
      )
    }
    if (claim.assignees.some((assignee) => assignee !== subject && assignee !== client)) {
      throw new OAuthError(
        'invalid_request',
        'The incoming claim needs to be assigned to the subject or client of the ID-JAG.'
      )
    }
    const visible = assigner ?? claim.assigners[0]
    if (!visible) {
      throw new OAuthError(
        'invalid_request',
        'Could not determine the assigner of the incoming access claim.'
      )
    }
    return visible
  }

  private async validateClaim(
    claim: VerifiedAccessClaim,
    subject: string,
    client: string
  ): Promise<void> {
    if (claim.assigners.length > 1) {
      throw new OAuthError('invalid_request', 'An access claim needs at most one assigner.')
    }
    const assigner = claim.assigners[0]
    try {
      const validated = await this.claimValidator.validate({
        ...(assigner ? { assigner } : {}),
        subject,
        client,
        access: claim.access,
        context: claim.context,
        storage: claim.storage,
      })
      if (assigner && validated && validated !== assigner) {
        throw new Error('the backing grant is assigned by a different user')
      }
    } catch (error: unknown) {
      throw new OAuthError('invalid_grant', `Invalid access claim: ${(error as Error).message}`)
    }
  }

  private async accessClaim(params: URLSearchParams): Promise<VerifiedAccessClaim | undefined> {
    const values = params.getAll('access')
    if (values.length === 0) {
      return undefined
    }
    if (values.length !== 1) {
      throw new OAuthError('invalid_request', 'The access parameter must have a single value.')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(values[0])
    } catch {
      throw new OAuthError('invalid_request', 'The access parameter needs to be JSON.')
    }
    try {
      return await verifyAccessClaim(parsed, ODRL_ID_JAG_CONTEXT)
    } catch (error: unknown) {
      throw new OAuthError('invalid_request', (error as Error).message)
    }
  }

  private verifyClaimIdentity(claim: VerifiedAccessClaim, subject: string, client: string): void {
    if (claim.assignees.some((assignee) => assignee !== client && assignee !== subject)) {
      throw new OAuthError(
        'invalid_request',
        'The access claim needs to be assigned to the authenticated client or subject.'
      )
    }
    if (
      claim.assigners.some((assigner) => assigner !== subject) &&
      !claim.assignees.every((assignee) => assignee === subject)
    ) {
      throw new OAuthError(
        'invalid_request',
        'The access claim needs to be assigned by the authenticated subject.'
      )
    }
  }

  private async verifyProof(request: HttpRequest): Promise<string | undefined> {
    const proof = request.headers.dpop
    if (proof === undefined) {
      return
    }
    if (typeof proof !== 'string') {
      throw new OAuthError('invalid_dpop_proof', 'Only a single DPoP header is allowed.')
    }
    try {
      return await verifyDpopProof(proof, 'POST', this.tokenEndpoint)
    } catch (error: unknown) {
      throw new OAuthError('invalid_dpop_proof', (error as Error).message)
    }
  }

  private getParameter(params: URLSearchParams, name: string): string {
    const values = params.getAll(name)
    if (values.length !== 1) {
      throw new OAuthError(
        'invalid_request',
        `The ${name} parameter is required and must have a single value.`
      )
    }
    return values[0]
  }

  private async verifyAudience(audience: string): Promise<void> {
    let url: URL
    try {
      url = new URL(audience)
    } catch {
      throw new OAuthError(
        'invalid_target',
        `${audience} is not a valid authorization server identifier.`
      )
    }
    if (url.protocol !== 'https:' || url.hash !== '') {
      throw new OAuthError('invalid_target', `${audience} needs to be an https audience URL.`)
    }

    if (url.pathname === '/') {
      if (
        url.search === '' &&
        (this.matchesOrigin(
          [...this.storageOrigins, ...this.authorizationServerOrigins],
          audience
        ) ||
          this.matchesOrigin([this.issuer.issuer], audience))
      ) {
        return
      }
      throw new OAuthError(
        'invalid_target',
        `${audience} is not a storage or authorization server known to this server.`
      )
    }

    if (
      url.pathname.startsWith('/.sai/') &&
      (isWithinBaseUrl(audience, this.issuer.issuer) ||
        this.matchesOrigin(this.authorizationServerOrigins, audience))
    ) {
      return
    }

    throw new OAuthError(
      'invalid_target',
      `${audience} is not a storage, authorization server, or trusted .sai service known to this server.`
    )
  }

  protected async isRegistryStorage(storage: string): Promise<boolean> {
    try {
      const description = await fetchLwsStorageDescription(storage, fetch)
      return !!description && descriptionHasStorageType(description, SAI.RegistryStorage)
    } catch (error: unknown) {
      this.logger.warn(
        `could not read the storage description of ${storage}: ${(error as Error).message}`
      )
      return false
    }
  }

  private matchesOrigin(origins: Array<string>, iri: string): boolean {
    let url: URL
    try {
      url = new URL(iri)
    } catch {
      return false
    }
    return origins.some((origin) => {
      try {
        return new URL(origin).host === url.host
      } catch {
        return origin === url.host
      }
    })
  }

  private writeJson(response: HttpResponse, status: number, body: Record<string, unknown>): void {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
}
