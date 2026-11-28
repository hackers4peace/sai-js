---
type: data-model
title: Grant wire model
description: The grant document as the data model reads and writes it: the ODRL policy, permission and target tree, the scope-specific target shapes, the grant* helpers that replace derived POJO fields, the required read-boundary checks, and toJsonLd as a per-level pick.
tags: [grants, odrl, data-model, json-ld, wire-model]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T14:19:28.935Z
sources:
  - id: openwiki-source-91b9eb868de58a18862849c3
    resource: repo://packages/authorization-agent/src/grant-chain.ts
  - id: openwiki-source-5685475b394b1360422a797d
    resource: repo://packages/components/src/temporal/activities/check-equivalence.ts
  - id: openwiki-source-6b6976370d0cdcf6bd57cad3
    resource: repo://packages/data-model/src/grant.ts
  - id: openwiki-source-c99ba288f13d0be1dd0e215d
    resource: repo://packages/data-model/test/framing/grant.test.ts
  - id: openwiki-source-9ef76ffcadd54e12b8ac2b57
    resource: repo://packages/data-model/test/framing/schema.test.ts
generated: { by: "pi", at: "2026-11-28T14:19:28.935Z" }
---

# Grant wire model

`GrantData` is the **wire shape** of a grant document. It is not a projection
with convenience fields: the POJO holds exactly what the grant resource holds,
and every derived fact is a function over that tree. That choice is what lets
the write path be a `pick` instead of a field-by-field copy, and it keeps the
read shape and the stored shape from drifting.

## 1. The POJO

```ts
export type GrantData = GrantId & {
  access: Array<OdrlPolicy>
  scopeOfGrant?: OpenTerm<ScopeOfGrantTerm>
  inheritsFromGrant?: string
  hasInheritingGrant?: Array<string>
}

export type FinalGrantData = GrantData & Required<Pick<GrantData, 'id'>>
```

`GrantId` is `{ id?: string; type: Array<OpenTerm<GrantClassTerm>> }`. The
vocabulary positions (`type`, `scopeOfGrant`, `profile`, `action`) are compact
tokens; IRI positions (`storage`, `source`, grant links) are absolute. The
grant's own frame list is `['access', 'scopeOfGrant', 'inheritsFromGrant',
'hasInheritingGrant']`, with `access` embedded (`{'@embed': '@always'}`), so the
policy tree arrives in one frame
([`grant.ts`](../../packages/data-model/src/grant.ts)).

There are no `storage`, `grantedBy`, `dataOwner`, `registeredShapeTree`,
`hasDataRegistration`, `hasDataInstance`, `assignee`, `action` or `target`
fields on `GrantData`, and no `normalizeTarget`/`normalizePermission`/
`normalizePolicy` pass. The same document is read, compared, and written back.

## 2. The ODRL tree

```ts
interface OdrlTarget {
  id?: string; uid?: string; owner?: string; storage?: string
  type: Array<OpenTerm<GrantClassTerm>>
  source: Array<string>
  registeredShapeTree?: string
  hasDataRegistration?: string
}

interface OdrlPermission {
  id?: string; uid?: string; assigner: string; assignee: string
  action: Array<OpenTerm<AccessModeTerm>>
  target: OdrlTarget
}

interface OdrlPolicy {
  id?: string; uid?: string
  type: Array<OpenTerm<GrantClassTerm>>
  profile: OpenTerm<AccessProfileTerm>
  permission: Array<OdrlPermission>
  scopeOfGrant?: OpenTerm<ScopeOfGrantTerm>
  inheritsFromGrant?: string
}
```

The grant policy is an ODRL `Agreement` with `profile: AccessProfile`. The
permission names the delegator as `assigner` and the delegatee as `assignee`;
the target names the data owner as `owner`, the storage as `storage`, and the
scope-specific resource in `source`.

Embedded policies, permissions and targets are not focus nodes of the frame, so
`frameNode` does not fill their absent set terms. `toOdrlPolicy` does that one
job: it fills `type`, `action`, `source` and the target `type` defaults and
requires `profile`, `assigner` and `assignee` per permission. Values it does not
know are preserved on the way through.

## 3. Scope-specific targets

`targetFor` decides what a target names, and `target.source[0]` is what the
helpers read back:

| Scope | Target type | `source` | Extra |
| --- | --- | --- | --- |
| `SelectedFromRegistry` | `Asset` | the selected instance | `registeredShapeTree`, `hasDataRegistration` |
| `AllFromRegistry`, `Inherited` | `AssetCollection`, `DataRegistration` | the registration | `registeredShapeTree` |
| `AllFromAgent` | `SocialAgent` | the target agent | `registeredShapeTree` |

`grantAccess` builds the policy from a `GrantPermissionInput`. For
`SelectedFromRegistry` it creates one permission per instance, each with its own
target; for the other scopes it creates one permission. It throws for an unknown
scope, a missing `registeredShapeTree`, or `SelectedFromRegistry` without a
registration. Every target carries `uid`, and the policy carries `uid` and
`scopeOfGrant`.

## 4. Derived helpers

Consumers reach the target facts through these functions rather than fields:

| Helper | Reads |
| --- | --- |
| `grantStorage(grant)` | `storage` of the first target |
| `grantDataOwner(grant)` | `owner` of the first target |
| `grantAssigner(grant)` | `assigner` of the first permission |
| `grantGrantee(grant)` | `assignee` of the first permission |
| `grantAccessModes(grant)` | every action across permissions, deduped |
| `grantTargets(grant)` | every target across permissions |
| `grantShapeTree(grant)` | the first target that names a shape tree |
| `grantRegistration(grant)` | a `DataRegistration` target's `source`, else a target's `hasDataRegistration` |
| `grantDataInstances(grant)` | the `source` of `Asset` targets that are not `DataRegistration` |
| `dataRegistryIri(grant)` | alias of `grantStorage` |

Two rules matter. A `ShapeTree` target names the tree as its `source`, so
`shapeTreeOfTarget` reads `source[0]` there; every other target carries
`registeredShapeTree` explicitly. A `DataRegistration` target names the
registration as its `source`, while an instance target carries
`hasDataRegistration`. `grantShapeTree` and `grantRegistration` return `''` when
the grant is not scoped that way (registry-set and data-registry admin grants
target storage, not a shape tree), so callers must treat `''` as "not scoped",
not as a missing value.

## 5. The read boundary

`fromJsonLd` expands the document, frames the grant with the term list above,
maps the policy tree through `toOdrlPolicy`, and fills `id`, `type`, `access`,
`scopeOfGrant`, `inheritsFromGrant` and `hasInheritingGrant`. The scope falls
back to the first policy's `scopeOfGrant` when the envelope does not carry one.

The reader then enforces what every consumer assumes: a grant without a
storage, a `grantedBy` or a data owner can be matched by nobody, so it throws
(`grant <id> is missing storage` and the corresponding `grantedBy`/`dataOwner`
messages) instead of handing out empty strings. `scopeOfGrant` stays optional:
an `AdminGrant` carries `scopeOfAdminGrant` instead, and the same reader serves
both. A shape tree or registration may legitimately be `''` for the non-scoped
admin grants.

## 6. The write path

`toJsonLd` writes the POJO back as the frozen ODRL/LWS/SAI shape:

- it picks the wire terms at each level (`GRANT_WIRE_TERMS`,
  `POLICY_WIRE_TERMS`, `PERMISSION_WIRE_TERMS`, `TARGET_WIRE_TERMS`), so an
  absent field is omitted rather than written as `undefined`;
- it adds the `AccessGrant` envelope class to `type` (a generated grant may
  carry only the document's own classes);
- it fills `uid ?? id` at policy, permission and target level, because a
  claim-derived policy can lack `uid` and a target must stay an IRI node;
- everything else is the read shape verbatim.

The result goes through `withContext(accessContext, …)`, and `putJsonLd`
expands it once so the wire body carries no `@context`. There is no second
whitelist and no write-frame selection: nothing is left to select.

`GeneratedGrants` distinguishes the two generated shapes. `sourceGrants` are
`FinalGrantData` whose parents link children by `inheritsFromGrant`.
`delegatedGrants` are top-level `GrantData` objects that also carry minted ids
and embed their children as objects in `hasInheritingGrant`, so the writer
flattens the tree before storing it.

## 7. How the rest of the system uses it

- **Chain validity** reads the whole tree through the helpers:
  `grantCovers` compares data owner, grantee orientation, shape tree,
  registration, storage, scope, access modes and instances; `parentCoversChild`
  checks the structural parent link; `grantChainValidity` runs the monotonic
  fixed point; `invalidGrantsAfterRemoval` derives the revocation closure. See
  [Grant equivalence and reuse](../architecture/grant-reuse.md) and
  [Authorization revocation and grant projections](../architecture/authorization-revocation.md).
- **Equivalence** compares helper values, not raw keys: scalar facts, the
  instance set, and an access-shape tuple list (assigner, assignee, target
  owner, action set, target type set, target source set) sorted into a multiset.
- **Delegated generation** consults only the mirrored peer grants and builds
  the new grant with `grantAccess`, so the permission tree is the only source of
  the target facts.
- **The permissions engine** evaluates a claim by turning its policy into the
  same shape and running the same coverage predicates
  (`grantCoversClaim`), which is why the grant and claim vocabularies share one
  context.

## 8. Tests

- [`packages/data-model/test/framing/grant.test.ts`](../../packages/data-model/test/framing/grant.test.ts)
  : frames AllFromRegistry, SelectedFromRegistry and Inherited grants from the
  shared fixture, checks that a multi-typed grant keeps `type` and `access` as
  arrays, and asserts the helpers' values.
- [`packages/data-model/test/framing/schema.test.ts`](../../packages/data-model/test/framing/schema.test.ts)
  : the framed keys are exactly `id`, `type` and the term list.
- `packages/authorization-agent/test/{grant-generation,grant-chain}.test.ts`:
  generation and chain coverage over the wire tree.
- `packages/components/test/{check-equivalence,grants-workflow,grants}.test.ts`
  and the Dagger `delegated-grants` / `access-grants` suites: reuse, storage
  and ACR lifecycle.

## Related pages

- [Data model entities](entities.md): where `GrantData` sits in the entity
  inventory.
- [Contexts and vocabulary terms](context-and-terms.md): the token positions
  the helpers normalize.
- [JSON-LD read/write layer](json-ld-layer.md): the framing and write helpers.
