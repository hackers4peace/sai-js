import {
  CONTEXT,
  INTEROP,
  LWS,
  ODRL,
  asAccessModeTerm,
  discoverAuthorizationAgent,
} from '@janeirodigital/interop-utils'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'

import type { VerifiedAccessClaim } from './access-claim.js'
import { verifyAccessClaim } from './access-claim.js'
import type { AccessClaimValidator } from './DelegatedAccessClaimValidator.js'
import type { PodEndpointStore } from './PodEndpointStore.js'
import { agentId } from './util/uriTemplates.js'

export class AdminImpersonationDenied extends Error {
  public static isInstance(error: unknown): error is AdminImpersonationDenied {
    return error instanceof AdminImpersonationDenied
  }
}

export interface AdminImpersonationInput {
  org: string
  subject: string
  client: string
  storage: string
}

export interface AdminImpersonationRequestAuthority {
  authorize(input: AdminImpersonationInput): Promise<VerifiedAccessClaim>
}

function claimActions(policy: unknown): Array<string> {
  const permissions = (policy as { permission?: Array<{ action?: unknown }> }).permission ?? []
  return permissions.flatMap((permission) => {
    const action = permission.action
    return (Array.isArray(action) ? action : [action]).filter(
      (value): value is string => typeof value === 'string'
    )
  })
}

export class AdminImpersonationAuthority implements AdminImpersonationRequestAuthority {
  private readonly agents = new Map<string, Promise<string | undefined>>()
  private readonly adminChecks = new Map<string, Promise<boolean>>()
  private readonly fetcher = new SparqlEndpointFetcher()

  public constructor(
    private readonly endpointStore: PodEndpointStore,
    private readonly claimValidator?: AccessClaimValidator
  ) {}

  protected async discoverAgent(webId: string): Promise<string | undefined> {
    return discoverAuthorizationAgent(webId, fetch)
  }

  protected async hasDataRegistryAdmin(endpoint: string, subject: string): Promise<boolean> {
    return this.fetcher.fetchAsk(
      endpoint,
      `
      ASK {
        GRAPH ?g {
          ?grant <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <${INTEROP.AdminGrant}> ;
                 <${INTEROP.scopeOfAdminGrant}> <${INTEROP.DataRegistry}> ;
                 <${LWS.access}> ?policy .
          ?policy <${ODRL.permission}> ?permission .
          ?permission <${ODRL.assignee}> <${subject}> .
        }
      }
    `
    )
  }

  public async authorize(input: AdminImpersonationInput): Promise<VerifiedAccessClaim> {
    const records = await this.endpointStore.findSparqlByWebId(input.org)
    if (records.length === 0) {
      throw new AdminImpersonationDenied(`${input.org} is not served by this authorization server.`)
    }
    if (records.some((record) => isSameStorage(record.podUrl, input.storage))) {
      throw new AdminImpersonationDenied(
        `${input.storage} is an own storage of ${input.org}; use the admin's own scope instead.`
      )
    }
    if ((await this.agentOf(input.subject)) !== input.client) {
      throw new AdminImpersonationDenied(
        'Admin impersonation requires the admin’s own authorization agent as client.'
      )
    }
    if (!(await this.isDataRegistryAdmin(input.org, records, input.subject))) {
      throw new AdminImpersonationDenied(`${input.subject} is not an admin of ${input.org}.`)
    }

    const claim = await this.claimValidator?.find?.({
      subject: input.org,
      client: agentId(input.org),
      storage: input.storage,
      forStorage: true,
    })
    if (!claim) {
      throw new AdminImpersonationDenied(`${input.org} holds no access grant for ${input.storage}.`)
    }
    return this.narrowToRead(claim)
  }

  private isDataRegistryAdmin(
    org: string,
    records: Array<{ podUrl: string; endpoint: string }>,
    subject: string
  ): Promise<boolean> {
    const key = `${org}\n${subject}`
    const cached = this.adminChecks.get(key)
    if (cached !== undefined) {
      return cached
    }
    const check = (async (): Promise<boolean> => {
      for (const record of records) {
        try {
          if (await this.hasDataRegistryAdmin(record.endpoint, subject)) {
            return true
          }
        } catch {
          continue
        }
      }
      return false
    })()
    this.adminChecks.set(key, check)
    return check
  }

  private async narrowToRead(claim: VerifiedAccessClaim): Promise<VerifiedAccessClaim> {
    if (
      !claim.access.every((policy) =>
        claimActions(policy).some((action) => asAccessModeTerm(action) === CONTEXT.read)
      )
    ) {
      throw new AdminImpersonationDenied(
        `${claim.storage} is not readable with ${claim.assignees.join(', ')}.`
      )
    }
    const narrowed = claim.access.map((policy) => {
      const { permission = [], ...rest } = policy as {
        permission?: Array<Record<string, unknown>>
      }
      return {
        ...rest,
        permission: permission.map((entry) => ({ ...entry, action: [CONTEXT.read] })),
      }
    })
    return verifyAccessClaim(narrowed, claim.context, claim.storage)
  }

  private agentOf(subject: string): Promise<string | undefined> {
    const cached = this.agents.get(subject)
    if (cached !== undefined) {
      return cached
    }
    const discovery = this.discoverAgent(subject).catch(() => undefined)
    this.agents.set(subject, discovery)
    return discovery
  }
}

function isSameStorage(a: string, b: string): boolean {
  return withoutTrailingSlash(a) === withoutTrailingSlash(b)
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/u, '')
}
