# Authorization Agent

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![npm version](https://badge.fury.io/js/%40janeirodigital%2Finterop-application.svg)](https://www.npmjs.com/package/@janeirodigital/interop-authorization-agent)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

## Early access

[Specifications](https://github.com/solid/data-interoperability-panel#solid-application-interoperability)
this library implements are still a work in progress. While we track changes
to the public API of this library with semver, the underlying data will be slightly changing
for the rest of 2021. We are commited to keep this implementation up to date.
If you plan to use your application in production please ask the specification editors
on the [public chatroom](https://app.gitter.im/#/room/#solid_specification:gitter.im)
about the stability of the data model.

## Creating Authorization Agent instance

Authorization Agent class provides a static `build` method to create instances.
It expects:

- `webId` - WebID of the user which this instance will be an authorization agent of.
- `agentId` - Unique IRI denoting this instance. The user will add it to their `WebID` and it will be used
  as `client_id` in Solid-OIDC
- dependencies
  - `fetch` - an authenticated fetch, for example [solid-client-authn-node](https://docs.inrupt.com/developer-tools/api/javascript/solid-client-authn-node/classes/Session.html#fetch)
  - `randomUUID()` - random UUID generator conforming to the [specification](https://wicg.github.io/uuid/)

```ts
import { randomUUID } from 'crypto'

import { getSessionFromStorage, Session } from '@inrupt/solid-client-authn-node'
import { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'

import { storage } from './oidc-storage'

const webId = 'https://alice.example/#id'
const agentId = 'https://authz.alice.example/'
const registryId = 'https://reg.example/alice'

// we assume that webId was used as sessionId the when session was created
const session = await getSessionFromStorage(webId, storage)

const agent = AuthorizationAgent.build(webId, clientId, registryId, {
  fetch: oidcSession.fetch,
  randomUUID,
})
```

## Agent Registry

An instance of Authorization Agent provides a useful method for accessing agent registrations

### Application Registrations

`applicationRegistrations(): AsyncIterable<CRUDApplicationRegistration`
is an async iterable over all the application registrations

```ts
for await (const registration of agent.applicationRegistrations) {
  // do something with the application registration
}
```

`async findApplicationRegistration(iri: string): Promise<CRUDApplicationRegistration | undefined>`
finds an application registration based on `client_id`, if one exists

```ts
const clientId = 'https://projectron.example/#app'
const registration = await agent.findApplicationRegistration(clientId)
```

### Social Agent Registrations

`socialAgentRegistrations(): AsyncIterable<CRUDSocialAgentRegistration>`
is an async iterable over all the social agent registrations

```ts
for await (const registration of agent.socialAgentRegistrations) {
  // do something with the social agent registration
}
```

`findSocialAgentRegistration(iri: string): Promise<CRUDSocialAgentRegistration | undefined>`
finds a social registration based on `webid`, if one exists

```ts
const webId = 'https://alice.example/#id'
const registration = await agent.findSocialAgentRegistration(webId)
```

## Access Authorization

Creating Access Authorizations is the primary responsibility of an Authorization Agent.

`async recordAccessAuthorization(authorization: AccessAuthorizationStructure): Promise<ReadableAccessAuthorization>`

Since access authorization is immutable, it is required to create a new one to replace the old one.

```ts
type AccessAuthorizationStructure = {
  grantee: string // webid or clientid
  hasAccessNeedGroup: string // iri
  dataAuthorizations: DataAuthorizationData[]
}
```

```ts
type DataAuthorizationData = {
  grantee: string // webid or clientid
  registeredShapeTree: string
  scopeOfAuthorization: string
  accessMode: string[]
  dataOwner?: string // webid
  hasDataRegistration?: string
  inheritsFromAuthorization?: string
  hasDataInstance?: string[]
}
```

## Access Grant

Based on existing Access Authorization the Access Grants can be created

`async generateAccessGrants(accessAuthorizationIri: string): Promise<GeneratedGrants>`

This method updates the appropriate agent registration to reference the newly created access grants.

```ts
const authorizationData: AccessAuthorizationStructure = {/* all the data */}
const authorization = await agent.recordAccessAuthorization(authorizationData)
await agent.generateAccessGrants(authorization.iri)
```

## Implementation notes

### Registry plane

Most registry reads use a `SparqlTransport`, not HTTP. `localSparqlTransport` reads the session's internal endpoint; the org's `/sparql-admin` transport lives in components. Every query runs in a `sparql.query` span with the endpoint, form, full text, and result count.

`graphDoc` reads `GRAPH <iri>` and `meta:<iri>` together because CSS keeps container and registration bodies in the metadata graph. `listContained` reads `lws:contains` from the meta graph, has no `ldp:contains` fallback, and filters auxiliary resources. `getContainingContainer` reads `lws:partOf`.

Registration and invitation lookups are list-and-scan over `listContained`, because peer registration bodies may live in `meta:` graphs that a `GRAPH` join would miss. Link-only views use one query: `getRegistrationLinks`, `getLinkedGrantOwners`, and `getReciprocalGrants` (two queries, skipping missing grant bodies). `presentGraphs` checks mirror presence in either graph. `getDataAuthorizationIfPresent` skips a row whose graph vanished between the container listing and the graph read, so a concurrent revocation cannot fail a whole listing. `findRolesWithMember` uses a `FILTER(?g = ?role)` self-graph guard so an embedded activity projection cannot create a phantom membership.

`getOpenSentAccessRequests` returns sent activities that still have no `AccessRequestGranted` or `AccessRequestArchived` for their snapshot id. `getOpenAccessRequestsOnRegistry` returns owner-side requests that have no `AuthorizationGranted` or `AuthorizationDenied` with a `satisfiesAccessRequest` back-link. `getAccessGrantsForGrantee` lists the grants that name the agent as assignee.

### Authorization agent

The session needs `fetch`, `randomUUID`, `sparqlEndpoint`, and an optional `sparqlEndpoints` map from pod URL to endpoint. `resolveEndpoint` picks the longest pod prefix; `sparqlTransportFor` returns a transport or throws when the IRI is outside the allowlist.

The session's own registry set is eager-loaded. `getRegistrySet(webId)` returns it directly for the session owner, and for any other owner discovers the authorization agent, reads the admin-only `Link: <registrySet>; rel="interop:hasRegistrySet"` header, loads the set, and caches it per session. The link is authoritative across servers, so a federated org authorization agent works.

`findDataRegistration` resolves the data registry's own pod endpoint when the allowlist has one, otherwise it falls back to the session endpoint. It lists the registry's `lws:contains` members and matches `registeredShapeTree`.

`getRole` returns undefined when a non-empty graph at the IRI does not type as a role. A client-id document can live at an application IRI, and without this guard it would frame as a pseudo-role.

`recordAdminAuthorization`, `adminAuthorizations`, `findAdminAuthorization`, and `deleteAdminAuthorization` manage admin authorizations in a chosen authorization registry. `typeGrantee` resolves an IRI through the social-agent registry, then the application registry, then the role registry. The grantee kind is never on the wire, so activity objects and grant payloads stay plain IRIs.

`findAffectedGrantees` returns grantees whose authorizations cover a peer as data owner, plus All-scope authorizations when no role is given. `findRoleUsage` reports whether a role is a grantee, which grantees it affects as data owner, and which authorizations use it. `getGrantees` expands a role grantee to its members.

`recordAccessAuthorization` creates the new DataAuthorizations first, then deletes the grantee's old authorizations that were not reused; children of a kept parent stay. Solid has no atomic transactions, so a failure between the steps can leave both sets until the next run; creating first avoids deleting an authorization before its replacement exists.

### Registrations, invitations, and roles

Write helpers run their duplicate checks on the registry plane, so the accept path and the write path share one containment reader. Application registrations and social agent registrations are minted through the storage strategy, then their ACRs are written. Containment is server-managed, so no container PATCH is needed. Only application grantees are auto-registered at grant time; `ensureApplicationRegistration` is find-first idempotent.

A social agent registration uses the peer's authorization agent as the ACR client. An invitation keeps its label untagged under `@none` until the flow tags it. `createRoleAt` is idempotent under retries: an existing role at the same IRI is left alone. `putRole`, `updateRole`, and `setRegisteredAgent` write with the shared context, which carries the `label` language-map container.

`replaceAccessGrants` and `replaceAdminGrantLinks` rewrite a link set in one PATCH that removes the old links and inserts the new ones, so the registration emits one Update notification. An unchanged set is a no-op. `loadReciprocalRegistration` is lazy; the leaf registration read no longer follows the reciprocal link. `discoverReciprocal` finds the peer's registration of this agent through the peer's authorization agent, and `discoverAndUpdateReciprocal` replaces or adds the link.

### Access needs and descriptions

An access description belongs to a set when it points `interop:inAccessDescriptionSet` at the set. `forAccessNeed` additionally requires `interop:hasAccessNeed`, and `forAccessNeedGroup` requires `interop:hasAccessNeedGroup`. `findInLanguage` matches the set's `usesLanguage` literal; nothing else uses that predicate, so the description-set link does not need to be matched too.

Description documents are read through `fetchJsonLd`, which tries the LWS JSON-LD profile before the plain `ld+json` fallback. A bare `Accept: application/ld+json` is not the storage Accept. `accessNeed` and `accessNeedGroup` resolve their children recursively. `reliableDescriptionLanguages` is the intersection of the need's languages and its shape tree's languages; for a group it is the intersection across every need.

### Data instances and registrations

`loadDataInstance` takes the containing registration from the instance's own `up` link when the caller does not pass a shape tree, which is the storage's stored `lws:partOf`. It never derives the parent from the IRI path, because flat storage allocates members as UUIDs under the storage root. A caller that already knows the registration passes it and saves the HEAD. For a blob, the description resource is framed and the blob IRI stays the data instance id.

`computeChildren` counts each referenced shape tree through the parent's `viaPredicate` and picks the child tree label for the requested language. `createDataRegistration` requires `partOf` and creates the registration as a container member through the identifier strategy.

### Authorizations and who has access

`matchesScope` is the shared scope rule. `All` covers everything; `AllFromAgent` requires the owner to be the data owner; `AllFromRegistry` matches the registration; `SelectedFromRegistry` matches the registration and the instance; `AllFromRole` requires the owner to be a member of the role; `Inherited` resolves its parent with a seen guard. An unknown scope throws.

`accessForResource` returns direct agents and role grantees separately, with access modes unioned and entries deduped. Role members are expanded at read time, so role changes apply without rewriting the authorization. An agent can appear in both lists.

The share build creates one `SelectedFromRegistry` authorization per agent and one `Inherited` child per selected child shape tree. Child registrations come from `ShareContextFacts` when the context's data pods are outside the session allowlist, otherwise from the session's pods.

`buildNestedDataAuthorizations` maps a granted structure onto access needs. It finds needs in the group and its children, copies the need's shape tree and access modes, sets `dataOwner` only for scopes below All and Inherited, sets the registration for `AllFromRegistry` and `SelectedFromRegistry`, and wires `Inherited` children to their parent through `inheritsFromNeed`. `generateDataAuthorizations` mints the parent and child IRIs, sets `inheritsFromAuthorization` on children, fills `hasInheritingAuthorization` on parents, and drops authorizations where the grantee is the data owner.

`replaceDataAuthorizationsForGrantee` keeps the children of every kept parent and deletes the rest. A denied authorization deletes all of the grantee's data authorizations. `storeDataAuthorizations` re-links children to parents before writing, because the activity frame drops the parent's reverse list; the child's forward `inheritsFromAuthorization` is the source. Each write is find-first, so a retry skips an existing resource.

`generateAuthorization` reads the grantee's existing authorizations over the registry plane. With `extendIfExists`, it starts by reusing all of them, then removes the ones that match a new registration and copies their selected instances into the new authorization. Only a `SelectedFromRegistry` match is accepted. The remaining edge cases are in Known gaps.

### Grants

`generateGrantsForAuthorization` skips `Inherited` data authorizations, because their parent handles them. Source grants are created when the data owner is absent or equals `grantedBy`; delegated grants are created when the data owner is absent or differs. `AllFromRole` iterates the role members: the grantor gets source grants, every other member gets delegated grants.

Source grant generation reads the data pods from the account allowlist when available, otherwise from the registry set's data registries. It matches the data authorization's registration or shape tree, requires the LWS storage root, and creates Inherited child grants when the authorization has children. The grant scope is `SelectedFromRegistry` when the authorization is selected, otherwise `AllFromRegistry`. If no grant is produced, it throws.

Delegated grant generation reads the mirrored peer side only. `MirroredPeerIndex` caches the social-agent listing and each reciprocal's grants for one regeneration, so the cost is not repeated per authorization. `presentGraphs` checks the mirror before framing, and a missing registration or grant graph raises `MirrorIncompleteError`, which the workflow retries. Grants are immutable, so a present graph is current. Child grants for Inherited authorizations are matched through the source grant's `hasInheritingGrant`; actions are the intersection with the source grant's actions.

`inheritingAuthorizations` unions the stored reverse list with the forward `inheritsFromAuthorization` query, because activity framing drops reverse terms on embedded nodes and older stored parents may lack the list.

`grantChainValidity` is a monotonic fixed point over rooted reachability. A root grant is valid when `grantedBy` equals the data owner. A delegated grant is valid when a valid upstream grant has the same data owner, shape tree, registration, and storage, lists the downstream grantor as assignee, covers the scope and access modes, and covers the selected instances. A same-request child is valid through its parent, but a delegated child also needs its own upstream. A cycle without a root never becomes valid. `invalidGrantsAfterRemoval` returns the removed grants plus grants that were valid before and invalid after, plus their descendants. Grants already invalid before the operation are not swept, and a grant with another valid upstream stays valid.

### Revocation

`revokeGrantsClosure` reads ownership and registry membership from the grant bodies, not from the IRI shape. A grant with no body is already gone and stays an idempotent echo. Existing grants must share one data owner, or the request fails as a whole with `mixed-owner`. The requester must be each grant's grantor or the data owner. Grantee self-revocation is deliberately not offered. Refusals are `RevocationError`s with a machine-readable code; the HTTP grant boundary maps the code to a status and JSON body.

### Activities

`createActivity` mints the activity IRI and writes it through the storage strategy. The frame list is `target`, `createdAt`, `actor`, `object`, `satisfiesAccessRequest`, and `grantee`. The need-based classes get a deep frame for the embedded request snapshot and its need group. Other classes embed `as:object` from the same document, while a live-link object stays a plain IRI string. `AuthorizationGranted` is decoded with one multi-`@id` frame for the activity and every embedded DataAuthorization, because a top-level match resolves reverse terms such as `hasInheritingAuthorization` while an embedded child does not.

`activityClass` finds the class by set membership, not position, because `@type` is unordered and the store may add storage types. The decoded tuple is canonicalized to `['Activity', '<Class>', <as:*>]`. An unknown class surfaces as an error instead of being silently mis-decoded. `createCompletion` writes a separate `ActivityCompleted` activity whose `target` is the completed activity; activities are never mutated. Duplicate completions are accepted for now. `getActivityCompletions` reads the completion rows in one typed query, and `getCompletedActivityIris` returns their targets.

## Known gaps

- `AuthorizationAgent.build` should reorder its arguments.
- `extendIfExists` still has edge cases: matching authorizations that do not include the new instance, inherited grants that need an additional authorization instead of a replacement, duplicate selected instances, and decisions about access-mode changes.
- `shareDataInstance` does not support delegated authorization or trusted-agent grantees, and it does not yet ensure that every shared agent has a social-agent registration.
- The session path of `shareDataInstance` writes against the session's own registry set. `buildShareDataAuthorizations` is the context-aware path intended for the org workflow.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
