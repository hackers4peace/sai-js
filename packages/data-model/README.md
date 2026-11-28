# Data model

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![npm version](https://badge.fury.io/js/%40janeirodigital%2Finterop-data-model.svg)](https://www.npmjs.com/package/@janeirodigital/interop-data-model)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

This package holds the read and write models for the SAI and LWS resources used by the other workspace packages. Each model exports a plain object type, a `fromJsonLd` reader, and, where the package writes that resource, a `toJsonLd` writer. Readers accept expanded, compacted, or flattened JSON-LD.

## JSON-LD context

`dataModelContext` is the shared context for the data model reads and writes. It is a superset of the per-model term needs. The extra terms are inert: `toRDF` expands only the keys that are present, and frame matching uses `requireAll=false` with a fixed `@id`.

`iriTermDef` builds node-reference terms from the shared vocabularies. The default is `{ '@id': ns[name], '@type': '@id' }`; `set: true` adds `@container: '@set'`. `@reverse` terms and literal terms stay explicit, for example `label: { '@id': SKOS.prefLabel }`.

The context uses `@version: 1.1`. The `type` term has `@container: '@set'`, so a single `rdf:type` always frames as a one-element array. The context has no `@protected`, because per-model spread overrides such as the data-instance `label` must remain possible.

`label` and `definition` are language maps (`@container: '@language'`). Tagged values index under their tag, untagged values under `@none`. `buildFrame` skips language-map terms, so framing returns the maps unchanged. There is one `label` term and it maps to `skos:prefLabel` everywhere; the old `prefLabel` key is gone.

The `as:` prefix resolves ActivityStreams classes in the activity `type` tuple (`as:Accept`, `as:Create`, `as:Add`) to compact IRIs. Activity classes compact to bare terms, so an activity frames as `type: ['Activity', '<Class>', <as:*>]`. The retired `interop:activityType` and `interop:payload` terms are gone.

`accessContext` composes the bundled LWS, ODRL, and SAI contexts. Its local ODRL part maps `uid` to `odrl:uid`, so an ODRL node can carry both `id` (`@id`) and `uid`. `grantContext` and `lwsGrantContext` are aliases of `accessContext`.

`acrContext` covers ACP access control resources. ACRs are JSON-LD now, not Turtle templates. They are built compacted, sent expanded, and read framed. `allow` values are the `acl:` modes (`Read`, `Write`, `Control`); `apply` and `anyOf` hold blank-node `Policy` and `Matcher` objects.

## Reading and writing

Most readers call `frameNode` with `dataModelContext` and then `projectNode` with a term list. `required` throws when a required term is missing; optional terms stay absent or fall back to `''` or `{}` where a consumer expects a value. `toJsonLd` wraps the document with `withContext`, so the result is ready to PUT as `application/ld+json`.

## Shape trees

`fromJsonLd` frames node properties and `references` in one call. Reference nodes embed with `{ '@embed': '@once' }` because they are child nodes, not IRIs. A subframe would make a dangling reference match nothing and disappear; a bare `@embed` can leave an id-only node that `referenceNodes` rejects. References deduplicate by shape tree and predicate, because one document may reference the same child tree more than once. A reference without `hasShapeTree` or `viaPredicate` makes the tree malformed.

`descriptionLanguages` is a document-wide lookup. The languages sit on the description sets, which are separate nodes linked by `inDescriptionSet`.

`getDescription` uses two selector frames. The first matches description sets by their declared language, because the tree document does not type them. The second matches the node whose `describes` is the tree and whose `inDescriptionSet` is that set. jsonld@9 matches when any frame property matches (`@requireAll: true` does not restrict it), so the code filters the exact pair afterwards.

`toJsonLd` exists for test round trips only.

## Data instances

`dataInstanceContext` starts from `dataModelContext` and changes three things. The tree's `describesInstance` predicate becomes `label`, `nfo:fileName` becomes `fileName`, and each reference's `viaPredicate` IRI becomes a key holding child instance IRIs. When the tree has no `describesInstance`, the `label` term is removed rather than set to `undefined`, because jsonld rejects non-string, non-object context terms. Removing it also keeps stray `skos:prefLabel` values out of instance documents.

`frameDataInstanceFromDoc` frames a document the caller already fetched. The org-context proxy path needs this: the admin session cannot dereference peer documents, and the org session does not exist on the admin server. For a blob, `docIri` is the description resource and `iri` stays the blob IRI.

`partOf` comes from the caller when known, otherwise from the `up` link relation on the instance response. `labelFromNode` returns `label` or `fileName`. `childIris` reads the reference for the requested child shape tree and throws when the tree has none. `isBlob` checks for `shapetrees:NonRDFResource`.

## Data registrations and registry sets

A registration exposes `contains` as the union of `ldp:contains` and `lws:contains`, deduplicated. `partOf` comes from `lws:partOf`; flat LWS storage records the parent in metadata, so the URI path does not tell it.

`RegistrySetData` requires the six core registries created by the account bootstrap: authorization, grant, social agent, application, invitation, and role. A missing core registry throws. The data registry list is multi-valued. The activity registry and the access request registry are optional and appear once something has been written to them.

A registration keeps the `interop:hasDataGrant` name for Interop compatibility; it links to `lws:AccessGrant` resources. `ApplicationRegistrationData.granted` is derived from whether that list is empty. `getAccessGrantIris` and `getAdminGrantIris` return an empty array when the link is absent.

## Grants

`GrantData` is the wire shape of the grant document. Nothing is derived: the ODRL policy, permission, and target tree stays as read, so `toJsonLd` can write the same fields back without adding or dropping any.

Vocabulary values (classes, scope, profile, actions) are the context's compacted tokens. IRI fields (storage, source, shape tree, registration, grant links) stay absolute.

`fromJsonLd` frames only the grant node terms: `access`, `scopeOfGrant`, `inheritsFromGrant`, `hasInheritingGrant`. Target facts live on the permission tree and are read through the `grant*` helpers. `toOdrlPolicy` fills the set-container defaults on embedded permissions and targets, which are not focus nodes, and requires `profile`, `assigner`, and `assignee`.

A grant without storage, `grantedBy`, or data owner fails at the read boundary. Such a grant could not match any consumer, so the reader throws instead of returning empty strings. `scopeOfGrant` may be absent on an admin grant, which carries `scopeOfAdminGrant` instead.

Scope mapping in `grantAccess`:

- `SelectedFromRegistry` targets an `Asset` with the instance in `source`.
- `AllFromRegistry` and `Inherited` target an `AssetCollection` that is also a `DataRegistration`, sourced from the registration.
- `AllFromAgent` targets a `SocialAgent` sourced from the agent.

`grantShapeTree` reads `registeredShapeTree`, or `source` on a `ShapeTree` target. `grantRegistration` reads `source` on a `DataRegistration` target, otherwise `hasDataRegistration`. `grantDataInstances` takes asset targets that are not registrations. `grantAccessModes` deduplicates actions across permissions and returns compacted tokens. Admin grants that target storage return an empty string for both the shape tree and the registration.

The write path picks the wire terms at each level and normalizes two values a builder may not have set. It adds the `AccessGrant` envelope class and defaults `uid` to `id`. Fields that are absent stay absent; `pick` never writes `undefined`.

## Data authorizations

A data authorization stores `grantee`, `grantedBy`, `registeredShapeTree`, `scopeOfAuthorization`, `accessMode`, and the optional links (`dataOwner`, `hasDataRegistration`, `satisfiesAccessNeed`, `inheritsFromAuthorization`, `hasDataInstance`, `hasInheritingAuthorization`). `inheritsFromAuthorization` points at the parent; `hasInheritingAuthorization` lists children found through inverse quads.

The same decoder serves a direct read and a node framed inside a larger frame, such as the activity read that frames an activity and its embedded authorizations in one call. `fromFramedNode` requires the four core fields only when `type` includes `interop:DataAuthorization`. This lets the decoder probe an authorization registry container that also holds `AdminAuthorization` and other resources. Foreign nodes keep the tolerant empty-field object, while a real authorization missing a term throws.

## Access needs and descriptions

`required` is derived from `interop:accessNecessity === interop:AccessRequired`. The caller fills `children` when it reads inheriting needs. `descriptionLanguages` comes from the whole document because the languages sit on description sets. `hasDataInstance` and `hasDataRegistration` appear only in request projections; a client ID or access need group document normally has neither. The caller also fills `AccessNeedGroupData.accessNeeds`.

`label` and `definition` on descriptions are language maps. `definition` is optional, and `hasAccessNeedGroup` falls back to `''` when missing.

## Access requests

A stored need-based access request is immutable. Granting references it, and the data owner's registry never rewrites it, so there is no status field (authorization-granting.md §6.3).

`fromJsonLd` embeds the group node and its needs. The default frame would return only the group IRI because `hasAccessNeedGroup` is `@id`-coerced. A single `rdf:type` frames as a scalar, so `type` is normalized to an array. The embedded group must contain at least one need. A group with no `hasAccessNeed` fails the nested frame and arrives as `null`; a node with no projected properties compacts to a bare IRI string. Both forms, and an empty need list, are invalid requests.

Group values are expanded IRIs. `dataModelContext` does not expand bare class names, so the payload carries full IRIs for `type`, `registeredShapeTree`, `required`, and `accessMode`.

## Authorization structures

These are RPC input shapes for authorization. They moved here from authorization-agent because data-model defines the payload contract and must not import from authorization-agent; authorization-agent re-exports the types, so existing imports keep working. The activity classes that could embed the shapes (`AuthorizationRequested`, `ShareRequested`) were dropped (authorization-granting.md Decision A). The `DataAuthorizationData` object carries the grant, so these shapes never appear on the wire.

Their fields are plain IRI strings, not `{ id, type }` references, which keeps the storage law for SPARQL-queried registries. The grantee kind never appears on the wire. The workflow infers it through `typeGrantee` to prevent spoofing. The retired `recordAuthorizationFromStructure` consumed `agentType` and was removed.

## Activities

There is one interface per activity RDF class. `type` is the discriminant tuple `['Activity', '<Class>', <as:*>]`, and `ActivityData` unions all members. `isActivityClass` checks `type[1]`, because the tuple literals make a bare `.includes` call awkward to type.

Fields are flat IRIs and literals on the wire. SPARQL-queried registries never hold `{ id, type }` reference objects. `XId` types exist only in the temporal workflow inputs the handler builds from these activities.

The primary object uses `as:object` in one of two forms. A live link is a single `as:object <iri>` triple. An embedded projection carries the node inline. It uses a minted `urn:uuid` when the id is known only at write, and the real id when the storage strategy pre-minted it or the resource already exists. Nothing dereferences an embedded projection; the fetched activity document already contains it.

Parties such as `admin`, `authorizationGrantee`, `peerId`, and role members are stored on the object, not as flat fields. Most activity classes drop `target`; the changed record's id is stored in `object.id`. `ActivityBase` keeps `target` for the classes that still use it, and `ActivityCompleted` uses it for the completed activity.

A single embedded `DataAuthorizationData` frames as an object, not a one-element array, because the value is framed with `@embed: '@always'`. `AuthorizationGranted` carries all grantees in one activity, and each object includes its grantee. `InvitationCreated` leaves out `capabilityUrl` (generated at PUT time) and `registeredAgent` (set at accept time). `RoleDeleted` embeds the full role because the role is gone after the DELETE; the embedded members let a retry derive the affected set. `AuthorizationRevoked` carries `grantee` as a routing key that survives deletion of the referenced authorizations. `AccessRequestGranted` and `AccessRequestArchived` are terminal and write no `ActivityCompleted`, and they point at the Sent activity's snapshot id. The full request snapshot lives once on the Sent activity.

`AuthorizationRequested` and `ShareRequested` were dropped. No RPC structure appears on the wire.

To add an activity class, extend `ActivityData`, add the vocabulary term and context entry, and add a row to the handler, `reconcileActivities`, and `events.ts` so each stays exhaustive.

## Access control resources

`agentRegistrationAcrJsonLd` gives the owner full access and the peer read access. The ACR document is at `<id>.acr` and its root node at `<id>.acr#root`, the id `rewriteFullAdminAccess` expects. Callers PUT it expanded through `putJsonLd`.

`registrySetAcrJsonLd` gives the owner full access only. Admins are added later by `rewriteFullAdminAccess`. `templates/RegistrySet.ts` emits the same graph as TriG, and the template test asserts the two are isomorphic.

`accessGrantAcrJsonLd` gives the owner full access and gives read access to an optional delegating `grantor`, an optional `peer`, or a `client` matcher. The `acr` argument is the ACR document IRI (the resource's `acl` link), so the root and controls use ids under `<acr>#...`.

`rewriteFullAdminAccess` removes the `#fullAdminAccess` control, its `acp:apply` policies and `acp:anyOf` matchers, and the root node's `acp:accessControl` and `acp:memberAccessControl` wiring. It then adds a fresh control and wiring. An empty `matchers` list removes the control entirely. The root is found by `${acrId}#root` or by the `acp:AccessControlResource` class; only when neither matches does the function create a `#root` node. The function clones the input document and never mutates it.

## Templates

`registrySetTemplate` emits the registry set and its ACR as TriG. `webIdTemplate` emits the WebID profile service links. `dataRegistryTemplate` emits a data registry graph.

## Exports

Several resource modules are exported as namespaces (`ShapeTree`, `Grant`, `Role`, and others), so their member names do not collide. `AgentId` and `AgentOrRoleId` are the boundary identities; workflow boundaries route on `type`.

## Known gaps

- `ShapeTreeDescriptionData.label` has no policy for a missing label yet.
- `AccessNeedGroupDescriptionData.hasAccessNeedGroup` falls back to `''` when absent; the old TODO asked for proper handling.
- `ShareDataInstanceStructure` duplicates `ShareAuthorization` from `api-messages` in sai-impl-service.
- `getDescription` filters the exact description pair after framing because jsonld@9 matches when any frame property matches.
- The WebID template has an open TODO at hackers4peace/sai-js#91.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
