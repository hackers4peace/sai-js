---
type: data-model
title: Data model entities
description: The data-model package's JSON-LD POJO entities: registries, registrations, grants, roles, access needs, shape trees and activities, with their server-managed containment, the framing-based readers, the ACR JSON-LD builders rooted at #root, and the bootstrap TriG templates.
tags: [data-model, json-ld, solid, entities, typescript]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T14:19:28.935Z
sources:
  - id: openwiki-source-1d72172ac5b4243a0342f708
    resource: repo://packages/application/src/grant.ts
  - id: openwiki-source-4882e1fd924283cc46a8913e
    resource: repo://packages/authorization-agent/src/access-description-set.ts
  - id: openwiki-source-a53c5361cefa789231b20bc0
    resource: repo://packages/authorization-agent/src/authorization.ts
  - id: openwiki-source-91b9eb868de58a18862849c3
    resource: repo://packages/authorization-agent/src/grant-chain.ts
  - id: openwiki-source-0531e8ebff475ca0a556fc29
    resource: repo://packages/authorization-agent/src/grant-generation.ts
  - id: openwiki-source-a3ebe61b7dbf9a95d1051312
    resource: repo://packages/components/src/temporal/activities/grants.ts
  - id: openwiki-source-03c71d0f7eed5c1f113d08e3
    resource: repo://packages/components/src/temporal/workflows/grants.ts
  - id: openwiki-source-c5fff05399966b99ee0942ee
    resource: repo://packages/data-model/src/access-need.ts
  - id: openwiki-source-8b149b790c910713311c36a2
    resource: repo://packages/data-model/src/acr.ts
  - id: openwiki-source-40eb9f7315a1082fe32671da
    resource: repo://packages/data-model/src/activities.ts
  - id: openwiki-source-9d948095f3f5ea720e39040b
    resource: repo://packages/data-model/src/agent-registration.ts
  - id: openwiki-source-4c483ee0e31262852db887ef
    resource: repo://packages/data-model/src/application-registration.ts
  - id: openwiki-source-3c1f107e8ef50fc77806f71c
    resource: repo://packages/data-model/src/authorization-registry.ts
  - id: openwiki-source-5f3a5827ade0bebc11f29499
    resource: repo://packages/data-model/src/context.ts
  - id: openwiki-source-55719eab9d1c37202ec0cc48
    resource: repo://packages/data-model/src/data-authorization.ts
  - id: openwiki-source-42b7781fbb51339433b3e01d
    resource: repo://packages/data-model/src/data-instance.ts
  - id: openwiki-source-6b6976370d0cdcf6bd57cad3
    resource: repo://packages/data-model/src/grant.ts
  - id: openwiki-source-81127af59080ceff3a2cde89
    resource: repo://packages/data-model/src/index.ts
  - id: openwiki-source-baaabdb26a02bad8b3a7b3f4
    resource: repo://packages/data-model/src/registry-set.ts
  - id: openwiki-source-12dd5601be4d1b21ac977892
    resource: repo://packages/data-model/src/templates/index.ts
  - id: openwiki-source-f85019c83f715134175770e1
    resource: repo://packages/data-model/test/framing/access-need.test.ts
generated: { by: "pi", at: "2026-11-28T14:19:28.935Z" }
---

# Data model entities

`@janeirodigital/interop-data-model` (`packages/data-model`) is the pure,
dependency-light JSON-LD POJO layer shared by the `application` and
`authorization-agent` packages. It owns entity data types, `fromJsonLd` readers,
the shared `dataModelContext`, ACP/ACR JSON-LD builders, and the bootstrap TriG
templates. It imports neither of the other SAI packages (the shared
`DataModelDependencies` type lives in `authorization-agent/src/types.ts`).

The public surface is `packages/data-model/src/index.ts`. Entities are exported
both as `type` (the data shape) and as namespaces for the helper modules
(`Role`, `ShapeTree`, `RegistrySet`, `AccessNeed`, `SocialAgentRegistration`, …),
so a `RoleData` type and the role helpers cannot collide.

## Entity groups

- **Registries and registrations** — `RegistrySetData` lists the registries a
  context owns. Six are required: authorization, grant, social-agent,
  application, invitation and role. `hasDataRegistry` is a set because a
  registry set can own several data registries. The activity and access-request
  registries are optional: the account bootstrap creates them, while older or
  partially migrated sets may not have them yet
  ([`registry-set.ts`](../../packages/data-model/src/registry-set.ts)). The
  agent registries and registrations are the `SocialAgentRegistryData` /
  `ApplicationRegistryData` / `InvitationRegistryData` and
  `SocialAgentRegistrationData` / `ApplicationRegistrationData` /
  `SocialAgentInvitationData` shapes.
- **Authorization and grants** — `DataAuthorizationData`, `AdminAuthorizationData`
  and the grant registry shapes. `GrantData` is the **wire shape** of a grant
  document: `access` (the ODRL policy tree), `scopeOfGrant`, `inheritsFromGrant`
  and the framed reverse `hasInheritingGrant`. Target facts (storage, data
  owner, shape tree, registration, instances) are read through the `grant*`
  helpers, not stored as fields; see [Grant wire model](grant-wire-model.md).
  `FinalGrantData` adds the required id. `DataAuthorizationData` carries the
  optional `hasDataInstance` for `SelectedFromRegistry` scope, and a grant in
  that scope is built with one `Asset` permission per instance.
- **Data** — `DataRegistryData`, `DataRegistrationData`, and the read-only
  `DataInstanceData` with the frame helpers `frameDataInstance`,
  `frameDataInstanceFromDoc`, `labelFromNode` and `childIris`. There is no
  write-side `DataInstance` class.
- **Access needs** — `AccessNeedData` (recursive `children`, `required` derived
  from `interop:accessNecessity`, `descriptionLanguages`) and
  `AccessNeedGroupData`, plus the `*Description` shapes (`AccessDescriptionData`,
  `AccessNeedDescriptionData`, `AccessNeedGroupDescriptionData`). Request
  projections add the optional `hasDataInstance[]` and `hasDataRegistration`
  fields; a normal client access-need-group document carries neither
  ([`access-need.ts`](../../packages/data-model/src/access-need.ts)).
- **Roles** — `RoleData` with a language-mapped `label` and `members`.
- **Shape trees** — `ShapeTreeData` with `references` (each
  `{ shapeTree, viaPredicate }`). References are framed with
  `{'@embed': '@once'}` and deduped by (shape tree, predicate); a reference node
  missing either field, or left as an id-only node, is a malformed tree.
  `descriptionLanguages` stays a document-wide lookup because the language tags
  live on separate description-set nodes
  ([`shape-tree.ts`](../../packages/data-model/src/shape-tree.ts)).
- **Activities** — `ActivityData`, a discriminated union of one member per RDF
  activity class (including the terminal `AccessRequestGranted` and
  `AccessRequestArchived`), with `isActivityClass` membership checks. The wire
  form is flat: `type` is the class tuple and fields are plain IRIs/literals
  (no nested `payload`, no `{ id, type }` ref objects stored in registries).
- **Messages and identity** — `AccessRequestMessage` / `NeedBasedAccessRequest*`
  / `AccessRevocationMessage`, `WebIdProfileData`, `ClientIdDocumentData`, and
  `DataOwnerData`.

## Containment and wrapper removal

The registry wrappers are gone; members are enumerated directly from the
container:

- `AgentRegistrationData` links its grants through `hasDataGrant` (an
  `interop:hasDataGrant` string array) — there is no `AccessGrant` wrapper
  resource. `ApplicationRegistrationData.granted` is **derived** (the
  registration has any data grants), never a persisted field.
- The authorization registry is a bare `{ id }` container whose members are
  `ldp:contains` children framed straight into `DataAuthorizationData` — there
  is no `AccessAuthorization` wrapper resource. Containment is
  **server-managed `ldp:contains`**: no client-managed
  `interop:hasDataAuthorization` writes.
- Deny/replace **physically DELETE** the grantee's non-reused data-authorization
  resources via `replaceDataAuthorizationsForGrantee` (which computes the IRIs to
  delete and issues `DELETE` requests), rather than orphaning them. Explicit
  revocation (the `RevokeAuthorizations` leg) deletes the selected resources
  through the revocation workflow's `deleteAuthorizations` activity — see
  [Authorization revocation and grant projections](../architecture/authorization-revocation.md).

## POJO invariants

- Most resource POJOs require `id: string`. The exceptions are `GrantData.id?`
  and `DataAuthorizationData.id?`, whose "final" forms
  (`FinalGrantData`, `FinalDataAuthorizationData`) add the required `id` back.
- `GrantData` has **no `delegationOfGrant`**: delegated-chain validity is a
  match-based predicate (a root grant with `grantedBy == dataOwner`, or an
  upstream grant covering grantee, dataOwner, shape tree, registration, scope
  and access modes), not a stored pointer. `inheritsFromGrant` is written on
  the child; `hasInheritingGrant` is a `@reverse` framing term and is never
  written as its own triple. Grant equivalence treats both as tree structure,
  not semantic fields (see
  [Grant equivalence and reuse](../architecture/grant-reuse.md)).
- `GeneratedGrants` separates the two generation shapes: `sourceGrants` are
  `FinalGrantData` (ids minted; parents link children by IRI) while
  `delegatedGrants` are top-level `GrantData` objects that also carry minted ids
  and embed their children as objects in `hasInheritingGrant`, so the writer
  flattens the nesting.
- `type` is always `string[]` (the shared `dataModelContext` maps `@type` to a
  set container, and the POJO types declare `type: string[]`).
- The access-description set is a **derived, read-only split**: `forAccessNeed`
  and `forAccessNeedGroup` select the description IRIs from the set dataset, and
  `loadDescriptions` fetches and loads the `AccessNeedDescriptionData` and
  `AccessNeedGroupDescriptionData` POJOs. There is no set-level POJO and no
  set-level round-trip
  ([`access-description-set.ts`](../../packages/authorization-agent/src/access-description-set.ts)).
- `DataInstanceData` is read-only: only the frame helpers exist; blob upload and
  description patching belong to the application. Grant iteration yields
  **instance IRIs** (an `AsyncIterable<string>`) and lives in the application
  package ([`application/src/grant.ts`](../../packages/application/src/grant.ts)).

## JSON-LD framing

Most readers frame an expanded document through `frameNode(doc, context, id,
{ terms })`: the model's `*_TERMS` list becomes the frame's `@explicit`
property list, `frameNode` fills `[]` for absent set terms, and `projectNode`
projects the result. Each model declares its framed shape as a `Framed*` type
and casts once at the boundary, so the mapper keeps only the derived values
(access-need `children`/`required`, application-registration `granted`,
registry-set wrappers, shape-tree references). The raw JSON-LD helpers are
documented in [JSON-LD read/write layer](json-ld-layer.md); the schema test
asserts that a framed node's keys are exactly `id`, `type` and the model's term
list ([`framing/schema.test.ts`](../../packages/data-model/test/framing/schema.test.ts)).

Models with language-map terms (`Role`, `WebIdProfile`,
`SocialAgentRegistration`, `SocialAgentInvitation`, the two access-need
description models and `ShapeTreeDescription`) keep the context-wide frame and
`projectNode`, because a language-map term cannot appear in a frame. Data
instances build their own context from the shape tree. See
[Contexts and vocabulary terms](context-and-terms.md).

## ACR builders and bootstrap templates

Access Control Resources are built as **JSON-LD**, not Turtle.
`packages/data-model/src/acr.ts` exports:

- `agentRegistrationAcrJsonLd({ id, owner, peer })` — the owner
  (read/write/control) plus peer (read) ACR for an agent registration.
- `accessGrantAcrJsonLd({ acr, resource, owner, grantor?, peer?, client? })` —
  the owner full-access ACR plus optional delegating-grantor read and
  peer/client read matchers.
- `registrySetAcrJsonLd({ id, owner })` — the bootstrap registry-set ACR
  (owner-only).
- `rewriteFullAdminAccess(doc, acrId, matchers)` — a pure function that removes
  the existing `#fullAdminAccess` control (its policies and matchers,
  transitively) and its root wiring, then adds a fresh control plus wiring from
  the supplied admin matchers; an empty matcher list drops the control.

Every ACR document roots at `<acr>#root`, and the root is found by that id or by
the `acp:AccessControlResource` class, so an ACR written elsewhere is wired
instead of gaining a second root. Callers PUT these compacted documents through
`putJsonLd`, so ACP never crosses a Turtle boundary. The remaining
`packages/data-model/src/templates/` exports are the **bootstrap TriG**
fragments used when provisioning an account (`RegistrySet`, `WebId`,
`DataRegistry` and the shared `AgentAndClient` type). The template test asserts
that the RegistrySet template's ACR graph is isomorphic to
`registrySetAcrJsonLd`, so the two serializations cannot drift.

These templates are posted to the per-pod Fuseki datasets during account
bootstrap (see
[Per-pod storage and isolation](../architecture/storage-isolation.md)).

## Related pages

- [JSON-LD read/write layer](json-ld-layer.md) — the transport and framing
  helpers.
- [Contexts and vocabulary terms](context-and-terms.md) — the shared contexts
  and token maps.
- [Grant wire model](grant-wire-model.md) — the grant shape and helpers.
- [Per-pod storage and isolation](../architecture/storage-isolation.md) — where
  the bootstrap templates are posted.
