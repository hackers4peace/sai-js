---
type: data-model
title: Contexts and vocabulary terms
description: The JSON-LD contexts the data model reads and writes through: the shared dataModelContext, the composed access/claim context, the ACR and per-instance contexts, the type-scoped set containers, the CONTEXT/CONTEXT_IRI token maps, language maps, and the measured jsonld@9 constraints behind the deferred context split.
tags: [json-ld, context, vocabulary, tokens, framing, data-model]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T14:19:28.935Z
sources:
  - id: openwiki-source-c0205b43a17c234bb2f8a74c
    resource: repo://docs/jsonld.md
  - id: openwiki-source-5f3a5827ade0bebc11f29499
    resource: repo://packages/data-model/src/context.ts
  - id: openwiki-source-42b7781fbb51339433b3e01d
    resource: repo://packages/data-model/src/data-instance.ts
  - id: openwiki-source-a0697352922002c0061c07cc
    resource: repo://packages/utils/src/context-terms.ts
  - id: openwiki-source-77d94f7c6b181ff894971062
    resource: repo://packages/utils/src/lws-v1-context.ts
  - id: openwiki-source-260c4466022f2f059867cfd5
    resource: repo://packages/utils/src/odrl-id-jag-context.ts
  - id: openwiki-source-17bcd7b5b609fc92facdc420
    resource: repo://packages/utils/src/terms.ts
  - id: openwiki-source-720b7e4c7fce7bb125c0ff60
    resource: repo://packages/utils/test/terms.test.ts
generated: { by: "pi", at: "2026-11-28T14:19:28.935Z" }
---

# Contexts and vocabulary terms

Every reader and writer in the data model goes through a JSON-LD context. The
context is the schema for expansion and framing, and it is the single source of
term names: no model keeps a second term-to-IRI table. This page covers the
contexts, the vocabulary tokens derived from them, and the `jsonld@9` behaviour
the design depends on. The complete measured constraint table lives in
[`docs/jsonld.md`](../../docs/jsonld.md) §7.

## 1. Context inventory

| Context | Module | Used by |
| --- | --- | --- |
| `dataModelContext` | [`data-model/src/context.ts`](../../packages/data-model/src/context.ts) | every data-model read and write except grants, ACRs and data instances |
| `accessContext` (aliases `grantContext`, `lwsGrantContext`) | [`utils/src/odrl-id-jag-context.ts`](../../packages/utils/src/odrl-id-jag-context.ts) | grants, access requests, the ID-JAG `access` claim, and the `CONTEXT` token maps |
| `acrContext` | [`data-model/src/context.ts`](../../packages/data-model/src/context.ts) | ACR builders and `rewriteFullAdminAccess` |
| `dataInstanceContext(shapeTree)` | [`data-model/src/data-instance.ts`](../../packages/data-model/src/data-instance.ts) | one data-instance document, built from its shape tree |
<!-- openwiki: broken internal link [../../packages/utils/src] file "../../packages/utils/src" does not exist. Fix the href or restore the target, then delete this comment. -->
| bundled wire contexts (`lwsV1Context`, `odrlContext`, `saiContext`, `odrlIdJagContext`, OIDC) | [`utils/src/*-context.ts`](../../packages/utils/src) | resolved by URL through `localDocumentLoader`; never fetched |

`localDocumentLoader` maps known context URLs to the bundled documents and
falls back to `fetch` for unknown URLs. Verification of an ID-JAG claim never
depends on that fallback: the claim's context must be exactly
`ODRL_ID_JAG_CONTEXT`.

## 2. `dataModelContext`

The data-model dictionary aliases `id` to `@id` and defines `type` as
`{ '@id': '@type', '@container': '@set' }`, so a single `rdf:type` always frames
as a one-element array. It then defines:

- interop terms for registrations, grants, authorizations, roles and access
  needs, with `@type: '@id'` on node references and `@container: '@set'` on the
  multi-valued ones (`hasDataGrant`, `hasAdminGrant`, `hasAccessNeed`,
  `members`, `accessMode`, `hasDataInstance`, `hasDataRegistry`);
- reverse terms `hasInheritingGrant`, `hasInheritingAuthorization` and
  `hasInheritingNeed`, each `@reverse` of the corresponding forward link;
- containment (`ldp:contains`, `lws:contains`, `lws:partOf`) and shape-tree
  terms (`shape`, `describesInstance`, `expectsType`, `hasShapeTree`,
  `viaPredicate`, `references`, `descriptionLanguages`);
- SKOS `label` and `definition` as `@container: '@language'` language maps, and
  `note` as a literal;
- Solid/OIDC (`oidcIssuer`, `clientName`, `logoUri`), NFO `fileName`, the
  ActivityStreams party terms (`actor`, `target`, `object`, `createdAt`) and one
  class term per activity class.

It is a superset of every model's needs. Extra definitions are inert for
expansion, and reads are restricted by the model's own frame list rather than by
the context, so one dictionary serves all models. The context deliberately
carries no `@protected`: the per-instance label remap (§5) would otherwise need
a second context, and a type-scoped context is where protection actually
applies (§7).

## 3. `accessContext` and the claim context

`accessContext` is `odrlAccessContext`, built by spreading four bundled
contexts:

```ts
export const odrlAccessContext = {
  ...lwsV1Context['@context'],
  ...odrlContext['@context'],
  ...saiContext['@context'],
  ...accessClaimTerms,
}
```

Later spreads win, so the order is part of the contract. `accessClaimTerms`
declares the claim/grant vocabulary once for both the grant document and the
ID-JAG `access` claim:

- `type`, `access`, `permission` and `action` are always arrays;
- `action`, `profile` and `scopeOfGrant` are `@type: '@vocab'`, so their values
  frame as bare tokens (`read`, `AccessProfile`, `AllFromRegistry`) instead of
  compact IRIs;
- `assigner`, `assignee`, `uid`, `source`, `owner`, `storage`,
  `registeredShapeTree` and `hasDataRegistration` are `@type: '@id'`, so IRI
  positions stay absolute strings;
- `uid` maps to `odrl:uid` and is distinct from the node `id`. Claim-derived
  policies may lack it, which is why the grant writer fills `uid ?? id`.

The bundled LWS `AccessGrant` and `AccessRequest` definitions carry type-scoped
contexts. Those scopes declare `@container: '@set'` on `type` and `access` as
well: a type-scoped context shadows the top-level terms for a typed node, and
`@propagate: false` does not stop that. Without the scoped containers a grant
frames with a scalar `type` and an object `access`
([`utils/src/lws-v1-context.ts`](../../packages/utils/src/lws-v1-context.ts)).

`dataModelContext` and the access context define a few IRIs with different
shapes (`scopeOfGrant` and `scopeOfAdminGrant` are `@id` in one and `@vocab` in
the other; `Storage` is a class in both but with different scoping; it is never
read as a term). Those definitions are dead weight in the data-model dictionary
and are the reason the duplicate-definition check is still an open item rather
than a passing test (§8).

## 4. ACR context

`acrContext` is a separate dictionary because an ACR is a different document,
not a data-model entity: `acl:Read`/`Write`/`Control` as `allow` values,
`acp:resource`, `accessControl`, `memberAccessControl`, `agent`, `client`,
`allow`, and blank-node `apply`/`anyOf` policies and matchers. ACR documents are
built compacted, PUT expanded, and read framed like everything else.

## 5. The per-instance context

A data instance has no fixed vocabulary: the shape tree supplies the label
predicate and the child-link predicates. `dataInstanceContext(shapeTree)` copies
`dataModelContext` and overrides:

- `label` maps to the tree's `describesInstance` predicate; when the tree names
  none, the `label` term is removed so a stray `skos:prefLabel` on the instance
  cannot become the label;
- `fileName` maps to `nfo:fileName`;
- each reference's `viaPredicate` IRI becomes its own term with
  `@type: '@id'` and `@container: '@set'`, so child links frame as an array of
  IRIs.

The context is built per instance and never mutates the shared dictionary. The
label remap is the one place where the same term means two predicates, which is
why removing it (and reading the `describesInstance` IRI directly) is part of
the deferred context work below.

## 6. Vocabulary tokens

`packages/utils/src/context-terms.ts` turns a context into term maps:

- `contextTerms(context)` yields the token object (`{ AccessGrant:
  'AccessGrant', read: 'read', … }`);
- `contextIndex(context)` yields `iriByTerm` and the reverse `termByIri`, resolving
  compact prefixes through the context's own definitions and skipping keywords,
  `id`/`type` aliases and reverse terms;
- `pickTerms(context, keys)` selects a typed subset.

[`utils/src/terms.ts`](../../packages/utils/src/terms.ts) applies that to
`odrlAccessContext`:

```ts
const INDEX = contextIndex(odrlAccessContext)
export const CONTEXT = contextTerms(odrlAccessContext)
export const CONTEXT_IRI = INDEX.iriByTerm
```

`CONTEXT` is every term of the combined access context; code uses
`CONTEXT.AllFromRegistry`, `CONTEXT.AccessGrant`, `CONTEXT.read`. `CONTEXT_IRI`
is the token-to-IRI table used for SPARQL text and legacy boundaries. The typed
views `ScopeOfGrant`, `AccessMode`, `AccessNecessity`, `AccessProfile` and
`GrantClass` select the terms that belong in one position; their values are
still the `CONTEXT` tokens. `asScopeTerm`, `asAccessModeTerm`,
`asAccessNecessityTerm`, `asAccessProfileTerm` and `asGrantClassTerm` normalize
a token or an absolute IRI to the token (or `undefined`), and `scopeIri` /
`accessModeIri` resolve a token back to its IRI.

That split is the "one IRI representation per POJO" rule: **vocabulary
positions carry compact tokens, IRI positions carry absolute IRIs**. Framing
already produces that shape because the context declares `@type: '@vocab'` for
the vocabulary positions and `@type: '@id'` for the rest; the token helpers only
normalize values that arrive from SPARQL or from a hand-built policy. Grant code
therefore compares `CONTEXT.SelectedFromRegistry`, not an IRI constant, and
resolves through `CONTEXT_IRI` only where a wire form needs the IRI.

## 7. Measured `jsonld@9` behaviour

The design relies on these measured facts, not on assumptions about the
algorithm. [`docs/jsonld.md`](../../docs/jsonld.md) §7 holds the full table with
probe notes.

- A **type-scoped context shadows** the top-level definition for a typed node;
  `@propagate: false` does not prevent node-level shadowing. This is why the LWS
  scopes repeat the set containers.
- `@protected` throws only when an *applied* type scope redefines a protected
  term differently. It does not fire for a JavaScript-level merge (spreading a
  context and assigning a term) and does not fire when an `@import`ed term is
  overridden.
- An **`@import`ed document must not contain `@import`**; an array of imports
  works, and an override of an imported term is silent. Composition by import
  gives a single bundle source, not conflict detection.
- **A language-map term cannot appear in a frame**: jsonld@9 throws while
  compacting it, and `@explicit` combined with `@container: '@language'` throws
  as well. `frameFor` rejects such a term; models with language maps keep the
  context-wide frame.
- **A language cannot be selected by a frame.** Value patterns consult only the
  first subframe and `@language: []` fails expansion, so "preferred language,
  else untagged" is not expressible. The model keeps the map and picks with
  `pickLanguage`.
- A **single-valued term without `@omitDefault`** frames as `null`; a set term
  that is `@reverse` or `@type: '@vocab'` is omitted rather than framed as `[]`.
  `frameEntry`/`withSetDefaults` compensate, which is why the package contract
  is "a declared set term is always an array".
- `@base: null` in a fetched document suppresses resolution even when a base is
  supplied, and framing with a base but default options compacts IRIs to
  relative references. `fetchJsonLd` and `compactToRelative: false` close both
  paths.

## 8. Deferred: the context split

The current architecture is one global dictionary plus a per-model frame list.
That covers 12 of roughly 20 read models. The seven language-map models
(`Role`, `WebIdProfile`, `SocialAgentRegistration`,
`SocialAgentInvitation`, the access-need description models and
`ShapeTreeDescription`) and data instances frame with the context-wide
dictionary and project afterwards, because a language-map term cannot appear in
a frame.

[`docs/jsonld.md`](../../docs/jsonld.md) §6.7 records the options: extend the
per-model term lists with a container-stripped frame context (the smallest
change, no POJO impact), give each model its own context (adds closure, needs a
write-path audit), or register the shared context object under a versioned URL
through the loader (orthogonal, documents-only). Frames constrain reads only;
writes stay global-context plus explicit wire picks either way.

The remaining open items in §8 are the duplicate-definition test across the
bundled and per-model contexts, the `@protected` rollout once the data-instance
`label` remap is gone, an assertion that every write payload key expands to a
predicate, and `@import` composition. None of them changes current wire
behaviour.

## Related pages

- [JSON-LD read/write layer](json-ld-layer.md): how the contexts are used for
  framing, projection and writes.
- [Grant wire model](grant-wire-model.md): the token positions in practice.
- [ID-JAG access claims and impersonation](../architecture/id-jag-access-claims.md)
  : the claim context at the token boundary.
- [Data model entities](entities.md): the models that declare the term lists.
