import {
  accessGrantsUrl,
  accessRequestsUrl,
  agentId,
  buildOidcSession,
} from '@hackers4peace/sai-components'
import { getAgentRegistrationIri } from '@hackers4peace/sai-utils'
import { describe, expect, test } from 'vitest'

const aliceId = 'https://id/alice'
const bobId = 'https://id/bob'
const aliceAgentId = agentId(aliceId)
const bobAgentId = agentId(bobId)
const testClient = 'https://data/test-client/public/id'

describe('AgentIdHandler', () => {
  test('id', async () => {
    const response = await fetch(aliceAgentId)
    const doc = await response.json()
    expect(response.status).toBe(200)
    expect(doc.client_id).toBe(aliceAgentId)
    expect(doc['interop:hasAuthorizationRedirectEndpoint']).toBe('https://ui.auth/authorize')
    expect(doc['lws:AccessRequestService']).toBe(accessRequestsUrl(aliceId))
    expect(doc['lws:AccessGrantService']).toBe(accessGrantsUrl(aliceId))
  })
  test('cid', async () => {
    const response = await fetch(aliceAgentId, {
      headers: { Accept: 'application/cid' },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/cid')
    expect(await response.json()).toEqual({
      '@context': 'https://www.w3.org/ns/cid/v1',
      id: aliceAgentId,
      service: [
        {
          type: 'http://www.w3.org/ns/solid/interop#AuthorizationAgent',
          serviceEndpoint: aliceAgentId,
        },
        {
          type: 'https://www.w3.org/ns/lws#AccessRequestService',
          serviceEndpoint: accessRequestsUrl(aliceId),
        },
        {
          type: 'https://www.w3.org/ns/lws#AccessGrantService',
          serviceEndpoint: accessGrantsUrl(aliceId),
        },
      ],
    })
  })
  for (const method of ['HEAD', 'GET']) {
    describe('responds with social agent registry in headers', (): void => {
      test(method, async (): Promise<void> => {
        const session = await buildOidcSession(bobId, bobAgentId)
        const response = await session.authFetch(aliceAgentId, { method })
        expect(response.status).toBe(200)
        const linkHeader = response.headers.get('Link')
        expect(linkHeader).toBeDefined()
        expect(getAgentRegistrationIri(linkHeader!)).toBe('https://registry/alice/vzp6ky')
      })
    })
    describe('responds with application registry in headers', (): void => {
      test(method, async (): Promise<void> => {
        const client_id = testClient
        const session = await buildOidcSession(aliceId, client_id)
        const response = await session.authFetch(aliceAgentId)
        expect(response.status).toBe(200)
        const linkHeader = response.headers.get('Link')
        expect(linkHeader).toBeDefined()
        expect(getAgentRegistrationIri(linkHeader!)).toBe('https://registry/alice/cvmsa4')
      })
    })
    describe('responds with no Link if no registry was found', (): void => {
      test(method, async (): Promise<void> => {
        const client_id = 'https://missing.example'
        const session = await buildOidcSession(aliceId, client_id)
        const response = await session.authFetch(aliceAgentId)
        expect(response.status).toBe(200)
        const linkHeader = response.headers.get('Link')
        expect(linkHeader).toBeNull()
      })
    })
  }
})
