---
type: data-model
title: JSON-LD read/write layer
description: The JSON-LD transport in packages/utils: the fetch boundary that resolves every base IRI, frame-as-schema with @explicit term lists, the set-term contract, Framed* readers and projectNode, selector and multi-id frames, language maps, the expanded write path, container creation, and tracing.
tags: [json-ld, transport, framing, typescript, solid]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T14:19:28.935Z
sources:
  - id: openwiki-source-82daddf07d8ad3efedbe52d2
    resource: repo://packages/authorization-agent/src/activity-registry.ts
  - id: openwiki-source-81f61b66ae2ead4432d4358a
    resource: repo://packages/authorization-agent/src/sparql.ts
  - id: openwiki-source-5f3a5827ade0bebc11f29499
    resource: repo://packages/data-model/src/context.ts
  - id: openwiki-source-3b88bc37e6fa2b59ef014117
    resource: repo://packages/utils/src/identifier-strategy.ts
  - id: openwiki-source-d900b4364e5e03dbadc6c83e
    resource: repo://packages/utils/src/jsonld.ts
  - id: openwiki-source-ffa35cc9379c0d10f59dfee0
    resource: repo://packages/utils/src/notifications.ts
  - id: openwiki-source-5fb2d11486c54acb71821300
    resource: repo://packages/utils/src/sparql-update.ts
  - id: openwiki-source-228968b8fb4f70750899249e
    resource: repo://packages/utils/src/whatwg-fetch.ts
generated: { by: "pi", at: "2026-11-28T14:19:28.935Z" }
---

# JSON-LD read/write layer

All JSON-LD handling lives in `packages/utils`; it is the only package that
depends on `jsonld`. Reads **frame** an already-expanded document, writes
**expand** a POJO once and PUT it. Quad machinery survives only at the SPARQL
boundary.

The measured `jsonld@9` behaviour behind these helpers is recorded in
[`docs/jsonld.md`](../../docs/jsonld.md) §7. This page describes the code.

## 1. The fetch boundary

`fetchJsonLd(iri, fetch)` is the only place a base IRI enters the package
([`jsonld.ts`](../../packages/utils/src/jsonld.ts)):

1. GET with `Accept: application/ld+json; profile="https://www.w3.org/ns/lws/v1"`;
   on `406`/`415` retry with plain `application/ld+json`.
2. If an LWS-only server answers a container with the LWS JSON page listing
   (`@context` = the LWS profile, `items`, `id`), re-fetch it as `text/turtle`
   and convert with `fromRDF`. The listing loses the container's own RDF.
3. `base = response.url`: the final URL after redirects, not the requested IRI.
   A response without `url` throws; a test double must model the final URL.
4. Expand against that base, then `assertAbsoluteIris`. A document declaring
   `"@base": null` suppresses resolution and is rejected instead of producing
   relative IRIs.

The result is always the **expanded** form: full-IRI keys, node references as
`{ '@id' }`, literals as `{ '@value' }`, no `@context`. Downstream code never
needs a base. A non-OK response raises `HttpStatusError` carrying the IRI and
the status, so callers can classify it (the reciprocal mirror treats `404`/`410`
on a peer registration as terminal, everything else as retryable).

`WhatwgFetch` (`whatwg-fetch.ts`) is the single fetch type in the package.
`loader(decode)` composes the fetch and the reader: there are no per-model
`loadX` exports, consumers write `loader(fromJsonLd)` and infer `T` from the
reader.

## 2. Frames are the schema

A model declares its wire terms once (`*_TERMS`). `frameNode(doc, context, id,
{ terms })` turns that list into a frame with `frameFor`:

```js
{ '@context': context, '@id': id, '@explicit': true, <term>: entry … }
```

`@explicit: true` restricts the output to the listed properties, so a foreign
predicate never reaches the POJO and `projectNode` becomes a type assertion
rather than a filter. `frameFor` throws for a term the context does not define
(a typo would otherwise silently drop a property) and for a language-map term,
which `@explicit` cannot express at all.

Each entry is built by `frameEntry`:

- `@embed: '@never'`, so node references stay plain IRI strings;
- `@omitDefault: true` for every term that is not a forward `@set` term;
- overrides **merge** over that base, so `{'@embed': '@always'}` on an absent
  single-valued term still omits the key.

A forward `@set` term already frames as `[]` when absent, so it gets no
`@omitDefault` and **no `@default`**. `@default: []` is silently ignored for
`@reverse` and `@type: '@vocab'` terms, which the algorithm omits instead.
`frameNode` therefore finishes the job: `withSetDefaults` fills `[]` for every
declared set term of the frame's list. The package contract is **a declared set
term is always an array**, and the `Framed*` types declare those terms as
required arrays.

`buildFrame` is the context-wide variant: it frames every non-keyword,
non-language-map entry of the context. It is used by `frameDoc` and by
`frameNode` when no term list is passed (the language-map models and data
instances).

`frameDoc` requires a match and throws when the node is absent. `frameNode` is
its typed front: it strips the `@context` the frame embeds, guarantees `id`, and
applies the set defaults. `projectNode(node, terms)` projects the result to
`id`, `type` and the model's terms, returning `T` rather than a partial shape.

Accessors unwrap framed values: `framedValue` accepts a plain string, a
language/typed literal object or an `{ id }` object; `opt` reads one optional
value; `required` throws when a value the model needs is absent; `strs` accepts
scalar-or-array and returns `[]` when absent.

The shared `dataModelContext` maps `type` to a `@set` container, so a single
`rdf:type` is always a one-element array on reads and on expanded writes.

## 3. Selector and multi-subject frames

`frameMatches(doc, context, patterns)` frames **without** `@id`, so the patterns
select nodes and `@explicit` keeps the output narrow. It powers the two-step
shape-tree description lookup. One measured caveat: `@requireAll: true` on a
multi-property selector does not restrict the match: nodes matching any
pattern come back with non-matching properties `null`, so the caller filters
the exact pair.

`frameNodes(doc, context, iris, terms, overrides)` frames several subjects in
one call. `@id` accepts a list; matches come back top-level under `@graph`, each
normalized like `frameNode`. The difference from an embedded child matters: a
top-level match resolves its `@reverse` terms, while an embedded child does not.
This is why the `AuthorizationGranted` decode frames the activity and its
embedded `DataAuthorization` objects together in one call.

`findNodeIdByType(doc, typeIri, base?)` finds the first node of a type with a
`{ '@type': typeIri }` frame. `documentValues(doc, iri, predicate)` expands the
document and collects a predicate's values across every node. This is the deliberate
document-wide lookup for values that live on other nodes, such as the
description-set language tags of a shape tree. `containedIrisJsonLd` frames a
container's `ldp:contains` and `lws:contains` union and filters auxiliary
resources.

## 4. Language maps

`label` and `definition` are SKOS `@container: '@language'` maps: the untagged
value under `@none`, translations under their tags. A language-map term cannot
appear in a frame (jsonld@9 throws while compacting it), and `@explicit` with
such a term throws as well. `buildFrame` skips those terms and `frameFor`
refuses them, so a language-map model frames the whole context and projects
afterwards.

A frame cannot select a language either: value patterns consult only the first
subframe, and `@language: []` fails expansion. The model keeps the map and
`pickLanguage` picks the preferred tag, then `@none`, then the first value.
`LanguageMap` is the POJO type.

## 5. Activity decode

The authorization agent frames an activity once
([`activity-registry.ts`](../../packages/authorization-agent/src/activity-registry.ts)).
`ACTIVITY_TERMS` is the activity's own field list, and class-gated overrides
handle `as:object`:

- need-based classes embed the request snapshot with its complete group
  (`@embed: '@always'` and nested overrides), because the approval workflow
  resolves inherited children from the activity graph;
- every other class uses the wildcard `{'@embed': '@always'}` on `object`, so a
  snapshot object embeds while a live-link object stays a plain IRI string;
- `AuthorizationGranted` is decoded before that path:
  `authorizationGrantedActivity` reads the raw object IRIs, then calls
  `frameNodes` with `[activityIri, ...objectIris]` and the union of activity and
  `DataAuthorization` terms, and decodes each object with
  `DataAuthorizationFromFramedNode`. One frame, every node top-level, every
  `@reverse` resolved.

The class is derived by **set membership** (`activityClass`), never by tuple
position: `@type` is unordered and the store may return it in any order.
`activityType` then emits `['Activity', <class>, ...other non-storage types]`,
dropping only storage metadata types, so an unknown domain class survives.

## 6. Write path

`withContext(context, node)` attaches the context to a POJO.
`expandedJsonLd(doc)` expands it once and `assertAbsoluteIris` guards the
result; `putJsonLd(iri, fetch, doc, headers?)` PUTs that expanded body with
`Content-Type: application/ld+json`. The wire never carries a client `@context`,
and the write payload carries no base: a relative IRI is a bug and throws.

Expansion drops a key the context does not define (`@vocab` is deliberately not
set), so a write payload must be a wire shape, not a read POJO. `GrantData` and
`toJsonLd` follow that rule (see [Grant wire model](grant-wire-model.md)).
Resource CRUD uses raw JSON-LD; the SPARQL-patch helpers
(`insertPatch`/`deletePatch`/`addStatement`/`removeStatement`/
`replaceStatement`) accept JSON-LD documents and serialize them to N-Quads with
`toNQuads`. `toStore` converts a document to an N3 store for the
authorization-agent `sparql.ts`, which keeps quad machinery to turn transport
results back into JSON-LD. Both conversions still accept a base because they
may convert input that is not pre-expanded.

### Self-graph scoping

Every resource's document body lives in its own named graph. An activity's
`as:object` may embed a projection of a real resource, so the embedded node's
`rdf:type` and properties sit inside the activity's graph: one graph, two
subjects. Type-matching queries that read authoritative data therefore scope to
the subject's own graph (`FILTER(?g = ?s)`). `findRolesWithMember` uses
`FILTER(?g = ?role)` so a `roleMembershipChanged` projection of a to-be role
cannot assert a membership that keeps matching after the role changes.

## 7. Container creation

`createResource` executes a storage strategy's creation plan
([`identifier-strategy.ts`](../../packages/utils/src/identifier-strategy.ts)): a
POST with the LWS `Container` link for a container, or a plain POST for a
resource, followed by a description patch for containers. A POST must return a
server-assigned `Location` equal to the minted identifier; a description plan
discovers the description resource and applies an `INSERT DATA` patch built from
the expanded body. `mintResource` mints the identifier in the parent container.
There is no separate `createContainer` helper.

## 8. Notifications

`packages/utils/src/notifications.ts` replaces the external
`@solid-notifications/*` packages. `ChannelType` names the
`WebhookChannel2023` and `WebSocketChannel2023` channel-type IRIs,
`discoverSubscriptionService` HEADs a topic for its storage description, GETs
that description as JSON-LD, and finds the `notify:channelType` match;
`subscribeToNotificationChannel` POSTs a compacted JSON-LD channel request and
returns the server-assigned channel.

## 9. Tracing

The helpers wrap their work in spans under the `sai-jsonld` tracer:

- `fetchJsonLd` records the raw wire document as `sai.jsonld.raw`;
- framing records the framed node as `sai.jsonld.framed` (with `@context`
  stripped);
- `putJsonLd` records both the framed POJO and the expanded body actually PUT;
- `sai.jsonld.uri` names the subject.

Spans are recording-only: they cost nothing when tracing is off. The token
attribute contract is in [LWS auth client](../architecture/lws-auth.md#3-tracing).

## 10. Known debt

`packages/authorization-agent/src/access-description-set.ts` is still quad-based
(`parseJsonld` plus a `DatasetCore`) and selects description IRIs with quad
patterns. `parseJsonld` and `toStore` both run `jsonld.toRDF` and copy quads
into a new N3 store, so the two overlap.

## Related pages

- [Contexts and vocabulary terms](context-and-terms.md): the contexts the
  frames use.
- [Data model entities](entities.md): the models and their term lists.
- [Grant wire model](grant-wire-model.md): the read/write shape that depends on
  the term contract.
- [Activity outbox and events pipeline](../services/activity-lifecycle.md):
  where the activity decode is used.
