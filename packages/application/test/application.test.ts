import { randomUUID } from 'node:crypto'

import { grantAccess, grantDataOwner } from '@hackers4peace/sai-data-model'
import { FlatIdentifierStrategy, INTEROP } from '@hackers4peace/sai-utils'
import { describe, expect, test, vi } from 'vitest'

import { Application } from '../src'
import { statelessFetch } from './mock-fetch.ts'

const webId = 'https://alice.example/#id'
const applicationId = 'https://projectron.example/'

const linkString = `
  <https://projectron.example/#app>;
  anchor="https://auth.alice.example/bcf22534-0187-4ae4-b88f-fe0f9fa96659";
  rel="http://www.w3.org/ns/solid/interop#registeredAgent"
`

describe('applicatrion registration exists', () => {
  const mocked = vi.fn(statelessFetch)
  const responseMock = {
    ok: true,
    headers: { get: (name: string): string | null => (name === 'Link' ? linkString : null) },
  } as unknown as Response
  responseMock.clone = () => Object.assign({}, responseMock)

  test('should build application registration if discovered', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    expect(app.applicationRegistration?.id).toBe(
      'https://auth.alice.example/bcf22534-0187-4ae4-b88f-fe0f9fa96659'
    )
    expect(app.applicationRegistration?.registeredAgent).toBe('https://projectron.example/#app')
  })

  test('should load a webId profile', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    const profile = await app.loadProfile(webId)
    expect(profile.id).toBe(webId)
    expect(profile.label).toEqual({ '@none': 'Alice' })
  })

  test('should have getDataOwners method', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    const owners = await app.getDataOwners()
    expect(owners).toHaveLength(3)
    for (const owner of owners) {
      expect(owner.id).toBeTypeOf('string')
      expect(Array.isArray(owner.issuedGrants)).toBe(true)
      for (const grant of owner.issuedGrants) {
        expect(grantDataOwner(grant)).toBe(owner.id)
      }
    }
  })
})
describe('discovery helpers', () => {
  const expectedRedirectUriBase = 'https://auth.example/authorize'
  const mocked = vi.fn(statelessFetch)
  const responseMock = { ok: true, headers: { get: (): null => null } } as unknown as Response
  responseMock.clone = () => Object.assign({}, responseMock)

  test('should not build appliction registration if not discovered', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    expect(app.applicationRegistration).toBeUndefined()
  })

  test('should have authorizationRedirectEndpoint discovered', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    expect(app.authorizationRedirectEndpoint).toBe(expectedRedirectUriBase)
  })

  test('should have correct authorizationRedirectUri', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    expect(app.authorizationRedirectUri).toBe(
      `${expectedRedirectUriBase}?client_id=${encodeURIComponent(applicationId)}`
    )
  })

  // TODO: refactor to be independent from order of query parameters
  test('should provide shareUri', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(responseMock)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    const resourceUri = 'some-resource-uri'
    const shareUri = app.getShareUri(resourceUri)
    expect(shareUri).toBe(
      `${expectedRedirectUriBase}?resource=${encodeURIComponent(resourceUri)}&client_id=${encodeURIComponent(
        applicationId
      )}`
    )
  })
})

describe('pull for updates after the authorization flow', () => {
  const mocked = vi.fn(statelessFetch)
  // the app is NOT authorized yet: the authorization agent's HEAD carries no
  // registration link
  const noLinkResponse = { ok: true, headers: { get: (): null => null } } as unknown as Response
  noLinkResponse.clone = () => Object.assign({}, noLinkResponse)
  const linkResponse = {
    ok: true,
    headers: { get: (name: string): string | null => (name === 'Link' ? linkString : null) },
  } as unknown as Response
  linkResponse.clone = () => Object.assign({}, linkResponse)

  test('refreshRegistration discovers the registration once the authorization created it', async () => {
    mocked.mockResolvedValueOnce(await statelessFetch(webId)).mockResolvedValueOnce(noLinkResponse)
    const app = await Application.build(webId, applicationId, { fetch: mocked, randomUUID })
    expect(app.registrationIri).toBeUndefined()

    // the workflows created the registration in the meantime
    mocked.mockResolvedValueOnce(linkResponse)
    await app.refreshRegistration()
    expect(app.registrationIri).toBe(
      'https://auth.alice.example/bcf22534-0187-4ae4-b88f-fe0f9fa96659'
    )
    expect(app.applicationRegistration?.id).toBe(
      'https://auth.alice.example/bcf22534-0187-4ae4-b88f-fe0f9fa96659'
    )
    // the refresh bypasses the cache: a still-ungranted registration must not
    // be served from an earlier read
    const refreshInit = mocked.mock.calls.at(-2)?.[1] as RequestInit | undefined
    expect(refreshInit?.cache).toBe('no-store')
  })
})

describe('iriForNew', () => {
  const uuid = '6f1e6c1e-0000-4000-8000-000000000000'
  const scope = 'https://trees.example/Project'
  const storage = 'https://data.alice.example/'
  const registration = 'https://data.alice.example/reg'

  const stubGrant = (app: Application, dataRegistration: string): void => {
    vi.spyOn(app, 'getDataOwners').mockResolvedValue([
      {
        id: webId,
        issuedGrants: [
          {
            id: 'https://auth.alice.example/grant/1',
            type: [INTEROP.AccessGrant],
            access: grantAccess({
              scopeOfGrant: INTEROP.AllFromRegistry,
              owner: webId,
              storage,
              hasDataRegistration: dataRegistration,
              registeredShapeTree: scope,
              assigner: webId,
              assignee: applicationId,
              actions: [INTEROP.read],
            }),
            scopeOfGrant: INTEROP.AllFromRegistry,
          },
        ],
      },
    ] as never)
  }

  test('mints a flat IRI at the storage root and POSTs its UUID as the Slug', async () => {
    const flatIri = `${storage}${uuid}`
    const mocked = vi.fn(
      async () =>
        ({
          ok: true,
          headers: { get: (name: string) => (name === 'Location' ? flatIri : null) },
        }) as unknown as Response
    )
    const app = new Application(webId, applicationId, { fetch: mocked, randomUUID: () => uuid })
    stubGrant(app, registration)
    const resolve = vi.spyOn(app.identifierStrategies, 'resolve').mockResolvedValue({
      storageUrl: storage,
      storageRoot: storage,
      strategy: new FlatIdentifierStrategy(storage, () => uuid),
    })

    await expect(app.iriForNew(storage, scope)).resolves.toBe(flatIri)
    expect(resolve).toHaveBeenCalledWith(storage)
    expect(mocked).toHaveBeenCalledWith(
      registration,
      expect.objectContaining({
        method: 'POST',
        body: '[]',
        headers: expect.objectContaining({ slug: uuid }),
      })
    )
  })
})
