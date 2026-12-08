import { readFileSync } from 'node:fs'

import { ACL, ACP, INTEROP, LWS, ODRL } from '@hackers4peace/sai-utils'
import { DataFactory, Parser, Store } from 'n3'
import { describe, expect, test } from 'vitest'

// The seed must satisfy the C5 grant/link invariant: a registration only links
// grants stored in the same registry set, and the linked grant's assigner is
// that registry owner. This keeps source and delegated grants on the same
// grantor/registration side.
const registryTrig = readFileSync(
  new URL('../environments/data/registry.trig', import.meta.url),
  'utf8'
)

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'
const { namedNode } = DataFactory

interface Matcher {
  agent: string
  client: string
}

/** Every `acp:Matcher` reachable from a control through `acp:apply`/`acp:anyOf`. */
function matchersOf(store: Store, control: string, graphIri: string): Array<Matcher> {
  const graph = namedNode(graphIri)
  return store.getQuads(namedNode(control), ACP.apply, null, graph).flatMap(({ object: policy }) =>
    store.getQuads(policy, ACP.anyOf, null, graph).flatMap(({ object: matcher }) => {
      const agent = store.getQuads(matcher, ACP.agent, null, graph)[0]?.object.value
      const client = store.getQuads(matcher, ACP.client, null, graph)[0]?.object.value
      return agent && client ? [{ agent, client }] : []
    })
  )
}

/** Whether one policy on the control allows every requested mode. */
function allows(store: Store, control: string, graphIri: string, modes: Array<string>): boolean {
  const graph = namedNode(graphIri)
  return store.getQuads(namedNode(control), ACP.apply, null, graph).some(({ object: policy }) => {
    const allowed = new Set(
      store.getQuads(policy, ACP.allow, null, graph).map(({ object }) => object.value)
    )
    return modes.every((mode) => allowed.has(mode))
  })
}

describe('registry seed grant/link invariant', () => {
  test('every hasDataGrant target belongs to the registration registry and the same assigner', () => {
    const store = new Store(new Parser({ format: 'application/trig' }).parse(registryTrig))
    const registrations = [
      ...new Set(
        [INTEROP.SocialAgentRegistration, INTEROP.ApplicationRegistration].flatMap((type) =>
          store.getSubjects(RDF_TYPE, type, null).map((subject) => subject.value)
        )
      ),
    ]
    expect(registrations.length).toBeGreaterThan(0)

    let links = 0
    for (const registration of registrations) {
      const owner = new URL(registration).pathname.split('/')[1]
      const grants = store.getObjects(registration, INTEROP.hasDataGrant, null)
      for (const grant of grants) {
        links++
        expect(grant.value).toMatch(new RegExp(`^https://registry/${owner}/`, 'u'))

        const access = store.getObjects(grant, LWS.access, null)[0]
        expect(access, `no access policy for ${grant.value}`).toBeDefined()
        const permission = store.getObjects(access, ODRL.permission, null)[0]
        expect(permission, `no permission for ${grant.value}`).toBeDefined()
        const assigner = store.getObjects(permission, ODRL.assigner, null)[0]
        expect(assigner?.value).toBe(`https://id/${owner}`)
      }
    }
    expect(links).toBeGreaterThan(0)
  })

  test('every application grant linked from a registration has an ACR the app may read', () => {
    const store = new Store(new Parser({ format: 'application/trig' }).parse(registryTrig))
    const registrations = store.getSubjects(
      namedNode(RDF_TYPE),
      INTEROP.ApplicationRegistration,
      null
    )
    expect(registrations.length).toBeGreaterThan(0)

    let links = 0
    for (const registration of registrations) {
      const owner = new URL(registration.value).pathname.split('/')[1]
      const app = store.getObjects(registration, INTEROP.registeredAgent, null)[0]
      expect(app, `no registeredAgent for ${registration.value}`).toBeDefined()
      for (const grant of store.getObjects(registration, INTEROP.hasDataGrant, null)) {
        links++
        // The grant's own ACR, not the registry-set inheritance: the inherited
        // policy only admits the owner and the owner's authorization agent.
        const graph = namedNode(`${grant.value}.acr`)
        const readable = store
          .getQuads(null, ACP.client, app, graph)
          .some(
            ({ subject }) =>
              store.getQuads(subject, ACP.agent, namedNode(`https://id/${owner}`), graph).length > 0
          )
        expect(readable, `${app.value} cannot read ${grant.value}`).toBe(true)
      }
    }
    expect(links).toBeGreaterThan(0)
  })

  test('every access grant has a canonical ACR for its owner and grantee', () => {
    const store = new Store(new Parser({ format: 'application/trig' }).parse(registryTrig))
    const uas = new Map<string, string>()
    for (const { subject, object } of store.getQuads(
      null,
      INTEROP.hasAuthorizationAgent,
      null,
      null
    )) {
      if (subject.value.startsWith('https://id/')) {
        uas.set(subject.value, object.value)
      }
    }

    const grants = new Set([
      ...store.getSubjects(namedNode(RDF_TYPE), LWS.AccessGrant, null),
      ...store.getSubjects(namedNode(RDF_TYPE), INTEROP.AdminGrant, null),
    ])
    expect(grants.size).toBeGreaterThan(0)

    for (const grant of grants) {
      const registryOwner = new URL(grant.value).pathname.split('/')[1]
      const ownerId = `https://id/${registryOwner}`
      const ownerClient = uas.get(ownerId)
      if (!ownerClient) {
        throw new Error(`no authorization agent for ${ownerId}`)
      }

      const acr = `${grant.value}.acr`
      const graph = namedNode(acr)
      const root = namedNode(`${acr}#root`)
      expect(
        store.getQuads(root, RDF_TYPE, ACP.AccessControlResource, graph).length,
        `no #root AccessControlResource for ${grant.value}`
      ).toBe(1)
      expect(
        store.getQuads(root, ACP.resource, grant, graph).length,
        `ACR ${acr} does not point at ${grant.value}`
      ).toBe(1)

      const expectedControls = new Set([`${acr}#fullOwnerAccess`, `${acr}#peerReadAccess`])
      for (const predicate of [ACP.accessControl, ACP.memberAccessControl]) {
        const controls = new Set(
          store.getQuads(root, predicate, null, graph).map(({ object }) => object.value)
        )
        expect(controls, `wrong ${predicate} on ${acr}`).toEqual(expectedControls)
      }

      const fullOwner = `${acr}#fullOwnerAccess`
      expect(
        allows(store, fullOwner, acr, [ACL.Read, ACL.Write, ACL.Control]),
        `owner modes on ${acr}`
      ).toBe(true)
      expect(matchersOf(store, fullOwner, acr), `owner matcher on ${acr}`).toContainEqual({
        agent: ownerId,
        client: ownerClient,
      })

      const access = store.getObjects(grant, LWS.access, null)[0]
      if (!access) {
        throw new Error(`no access policy for ${grant.value}`)
      }
      const permission = store.getObjects(access, ODRL.permission, null)[0]
      if (!permission) {
        throw new Error(`no permission for ${grant.value}`)
      }
      const assigner = store.getObjects(permission, ODRL.assigner, null)[0]?.value
      const assignee = store.getObjects(permission, ODRL.assignee, null)[0]?.value
      if (!assigner || !assignee) {
        throw new Error(`no assigner or assignee for ${grant.value}`)
      }

      // Social agents read with their own UAS; an application reads as the
      // grantor; the public grantee is the ACP public matcher.
      const expectedPeer = uas.has(assignee)
        ? { agent: assignee, client: uas.get(assignee)! }
        : assignee === ACP.PublicClient
          ? { agent: ACP.PublicAgent, client: ACP.PublicClient }
          : { agent: assigner, client: assignee }
      const peerRead = `${acr}#peerReadAccess`
      expect(allows(store, peerRead, acr, [ACL.Read]), `peer modes on ${acr}`).toBe(true)
      expect(matchersOf(store, peerRead, acr), `peer matcher on ${acr}`).toContainEqual(
        expectedPeer
      )
    }
  })
})
