import type { GrantData, OdrlPolicy } from '@janeirodigital/interop-data-model'
import { Grant, grantAssigner } from '@janeirodigital/interop-data-model'
import { LWS, jsonld } from '@janeirodigital/interop-utils'
import type { Quad } from '@rdfjs/types'
import { DataFactory, Store } from 'n3'

import type {
  AccessClaimValidationInput,
  AccessClaimValidator,
} from './DelegatedAccessClaimValidator.js'
import { grantCoversClaim } from './grant-policy.js'
import type { SaiAuthorizationManager } from './SaiAuthorizationManager.js'

// oxlint-disable-next-line typescript/unbound-method -- n3's DataFactory methods never read `this`
const { namedNode } = DataFactory

export class OwnerAccessClaimValidator implements AccessClaimValidator {
  public constructor(private readonly manager: SaiAuthorizationManager) {}

  public async validate(input: AccessClaimValidationInput): Promise<string | undefined> {
    let data: Awaited<ReturnType<SaiAuthorizationManager['getAuthorizationData']>>
    try {
      data = await this.manager.getAuthorizationData(input.storage)
    } catch (error: unknown) {
      throw new Error(
        `could not read owner grants for ${input.storage}: ${(error as Error).message}`,
        {
          cause: error,
        }
      )
    }
    if (!data) {
      throw new Error(`no owner grants for ${input.storage}`)
    }

    const quads: Array<Quad> = Array.isArray(data) ? data : [...data]
    const store = new Store(quads)
    const grantIris = [
      ...new Set(store.getSubjects(namedNode(LWS.access), null, null).map((term) => term.value)),
    ]
    const doc = await jsonld.fromRDF(quads)
    const grants: Array<GrantData> = []
    for (const iri of grantIris) {
      try {
        grants.push(await Grant.fromJsonLd(doc, iri))
      } catch {
        continue
      }
    }

    const owners = new Set<string>()
    for (const raw of input.access) {
      const policy = raw as OdrlPolicy
      const covering = grants.filter((grant) =>
        grantCoversClaim(grant, policy, { assignees: [input.subject, input.client] })
      )
      if (covering.length === 0) {
        throw new Error('no owner grant covers the access claim')
      }
      for (const grant of covering) {
        owners.add(grantAssigner(grant))
      }
    }
    if (owners.size !== 1) {
      throw new Error('the access claim is covered by grants from more than one assigner')
    }
    return [...owners][0]
  }
}
