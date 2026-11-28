---
type: index
title: Quickstart
description: Task-routing map of the sai-js wiki — architecture, `.sai` authentication, data model, service layer, activity pipeline, Temporal workflows, access requests, revocation and grant projections, grant reuse, UI, testing, and operations pages at a glance.
tags: [quickstart, index, navigation]
sources:
  - id: openwiki-source-b8a927b0cc8a1ee64f5a4f78
    resource: repo://docker-compose.yaml
  - id: openwiki-source-5b54a58d1b51cd490b0e7162
    resource: repo://package.json
  - id: openwiki-source-c18acf0c50387f2e5ea026d1
    resource: repo://packages/components/src/ActivityWebhookHandler.ts
  - id: openwiki-source-92862eeddb750415b0a0a89f
    resource: repo://packages/components/src/ApiHandler.ts
  - id: openwiki-source-759ab06bf1f6a0b228effe16
    resource: repo://packages/components/src/IdJagTokenHandler.ts
  - id: openwiki-source-56e7dcd44fb9baa1be3d7400
    resource: repo://packages/components/src/SaiSession.ts
  - id: openwiki-source-3e8f48f62968e08a27cd3572
    resource: repo://packages/components/src/services/Account.ts
  - id: openwiki-source-ce3937bfbcfbea447784ab6a
    resource: repo://packages/components/src/SessionManager.ts
  - id: openwiki-source-431ff780c51bd57ac5545ec1
    resource: repo://packages/components/src/StorageExchangeAccessPolicy.ts
  - id: openwiki-source-a3ebe61b7dbf9a95d1051312
    resource: repo://packages/components/src/temporal/activities/grants.ts
  - id: openwiki-source-23775c3de52f3ab95a13cb8b
    resource: repo://README.md
generated: { by: "pi", at: "2026-11-28T20:26:32.997Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T20:26:32.997Z
---

# Quickstart

`sai-js` is a TypeScript monorepo implementing the
[Solid Application Interoperability specification](https://solid.github.io/data-interoperability-panel/specification/).
Use this map to find the page for the topic you need.

## Find your topic

| I want to… | Read |
| --- | --- |
| Understand the repo and packages | [Architecture overview](architecture/overview.md) |
| See the production landscape | [Deployment landscape](architecture/deployment-landscape.md) |
| Understand per-pod storage and isolation | [Per-pod storage and isolation](architecture/storage-isolation.md) |
| Understand the LWS/ID-JAG token model | [ID-JAG access claims and impersonation](architecture/id-jag-access-claims.md) |
| Authenticate `.sai` endpoints (ID-JAG, sessions, audiences) | [SAI endpoint authentication](architecture/sai-endpoint-authentication.md) |
| Understand the LWS client and tracing | [LWS auth client and tracing](architecture/lws-auth.md) |
| Understand org admins and contexts | [Organization admin model](architecture/org-admin.md) |
| Understand registry ACP scoping | [Registry permissions and admin scoping](architecture/registry-permissions.md) |
| Understand the service/workflow/AA boundary | [Domain-logic placement](architecture/domain-logic-placement.md) |
| Find deferred designs and open decisions | [Deferred and open designs](architecture/deferred-designs.md) |
| Understand cross-server/federation assumptions | [Federation constraints](architecture/federation.md) |
| Understand grant reuse and equivalence | [Grant equivalence and reuse](architecture/grant-reuse.md) |
| Understand revocation and grant projections | [Authorization revocation and grant projections](architecture/authorization-revocation.md) |
| Ask another agent for data (ODRL request profile, plain LWS, instance scope) | [Access request wire profile and need resolution](architecture/access-request-profile.md) |
| See the inter-peer topology | [Social graph](architecture/social-graph.md) |
| Learn the JSON-LD entities | [Data model entities](data-model/entities.md) |
| Learn the JSON-LD read/write helpers | [JSON-LD read/write layer](data-model/json-ld-layer.md) |
| Understand the JSON-LD contexts and vocabulary tokens | [Contexts and vocabulary terms](data-model/context-and-terms.md) |
| See the grant document shape and its helpers | [Grant wire model](data-model/grant-wire-model.md) |
| Understand the RPC contract and services | [RPC contract and service layer](services/rpc-and-services.md) |
| See the org-admin data plane | [Org-context data plane](services/org-context.md) |
| Trace the activity/outbox flow | [Activity outbox and events pipeline](services/activity-lifecycle.md) |
| See the async workflow machinery | [Temporal workflows and activities](temporal/workflows.md) |
| Find the interaction sequences | [Sequence and discovery flows](temporal/sequence-views.md) |
| See which user journeys are supported, and in which context | [Supported user journeys and per-context availability](architecture/user-journeys.md) |
| Ask whether a feature works as an org admin, or only as an individual | [Supported user journeys and per-context availability](architecture/user-journeys.md#what-actually-differs) |
| Understand the browser console | [Authorization UI](ui/authorization-ui.md) |
| Set up local development | [Local development environment](operations/development.md) |
| Deploy and observe | [Production deployment and observability](operations/deployment.md) |
| Run the test suite | [Integration test suite](testing/integration-tests.md) |
| Run the browser e2e suite | [Integration test suite — browser e2e](testing/integration-tests.md#browser-e2e) |
| Run package tests or the Dagger suite locally | [Local development environment](operations/development.md) |
| Inspect the supporting services | [Auxiliary services](integrations/auxiliary-services.md) |

## Core flow in one line

A UI action posts an `@effect/rpc` request to `ApiHandler`; a service validates
it and appends one **Activity** to the Activity Registry outbox; a Solid
Notifications webhook `Add` reaches `ActivityWebhookHandler`, which forwards it
to the events stream and (on the owner channel) starts a **Temporal workflow**
whose activities materialize grants/registrations and write an
**ActivityCompleted** — which the events stream delivers back to the UI.

Storage is **per pod**: one Fuseki dataset per registry/data pod and one Garage
bucket per data pod, resolved through the `PodEndpointStore` (see
[Per-pod storage and isolation](architecture/storage-isolation.md)). New
accounts are provisioned asynchronously by the `bootstrapAccount` Temporal
workflow; `startBootstrapAccount` returns the WebID immediately. Data-storage
requests are authorized by the LWS token the client presents (an ODRL access
claim, `scope: owner`/`admin`, or a public grant), not by a per-request grant
registry read; see
[ID-JAG access claims and impersonation](architecture/id-jag-access-claims.md).

`.sai` requests use a second, narrower chain: the agent's UAS mints an
identity-only ID-JAG for the target `.sai` URL and the request carries it as a
Bearer token; the DPoP credential never reaches a `.sai` route or a storage. See
[SAI endpoint authentication](architecture/sai-endpoint-authentication.md).
