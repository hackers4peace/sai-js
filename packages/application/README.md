# Application

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![npm version](https://badge.fury.io/js/%40janeirodigital%2Finterop-application.svg)](https://www.npmjs.com/package/@janeirodigital/interop-application)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

## Early access

[Specifications](https://github.com/solid/data-interoperability-panel#solid-application-interoperability)
this library implements are still a work in progress. While we track changes
to the public API of this library with semver, the underlying data will be slightly changing
for the rest of 2021. We are commited to keep this implementation up to date.
If you plan to use your application in production please ask the specification editors
on the [public chatroom](https://app.gitter.im/#/room/#solid_specification:gitter.im)
about the stability of the data model.

## Overview

```mermaid
flowchart TB

  subgraph Resource Owners
    Alice["👩 Alice"]
    ACME["🏢 ACME"]
    Bob["👨 Bob"]
  end

  subgraph Resource Servers
    AlHome["☁️ Home"]
    AlWork["☁️ Work"]
    AcRnd["☁️ R&D"]
    AcHr["☁️ HR"]
  end

  subgraph Scopes
    AlHProjects("🗄️ Projects")
    AlHTasks("🗄️ Tasks")
    AlWCalendars("🗄️ Calendars")
    AcRProjects("🗄️ Projects")
    AcRTasks("🗄️ Tasks")
    AcHProjects("🗄️ Projects")
    AcHTasks("🗄️ Tasks")
  end

  subgraph Resources
    AlHP1("📄 P1")
    AlHP2("📄 P1")
    AlHT1("📄 T1")
    AlHT2("📄 T2")
  end

  Alice -- :storage --> AlHome
  Alice -- :storage --> AlWork
  ACME -- :storage --> AcRnd
  ACME -- :storage --> AcHr

  AlHome -- :hosts --> AlHProjects
  AlHome -- :hosts --> AlHTasks
  AlWork -- :hosts --> AlWCalendars
  AcRnd -- :hosts --> AcRProjects
  AcRnd -- :hosts --> AcRTasks
  AcHr -- :hosts --> AcHProjects
  AcHr -- :hosts --> AcHTasks
  AlHProjects -- :contains --> AlHP1
  AlHProjects -- :contains --> AlHP2
  AlHTasks -- :contains --> AlHT1
  AlHTasks -- :contains --> AlHT2
```

## Example

The example shows the original API shape. The current accessor for data owners is `getDataOwnersAsync`; the notes below describe the current methods.

```ts
import { DatasetCore } from '@rdfjs/types';
import { Application } from '@janeirodigital/interop-application';
import { DataInstance } from '@janeirodigital/interop-data-model';
import { Session } from '@inrupt/solid-client-authn-node';
import { randomUUID } from 'crypto';
import { Store } from 'n3';

class Custom {
  localDataset: DatasetCore;

  constructor(private dataInstance: DataInstance) {
    this.localDataset = new Store([...dataInstance.dataset]);
  }

  delete(): Promise<void> {
    return this.dataInstance.delete();
  }

  update(): Promise<void> {
    return this.dataInstance.update(this.localDataset);
  }

  get dataset(): DatasetCore {
    return this.dataInstance.dataset;
  }

  set name(name: string): void {
    // manipulate this.localDataset to change project name
  }
}

class Project extends Custom {
  static shapeTree = 'https://solidshapes.example/trees/Project';
}
class Task extends Custom {
  static shapeTree = 'https://solidshapes.example/trees/Task';
}

(async function () {
  // authentication is handled by separate library
  // for example https://docs.inrupt.com/developer-tools/javascript/client-libraries/authentication/

  const session = new Session();
  await session.login({
    /* options */
  });

  // For simplicity we ommit handing redirect to user's Solid-OIDC Provider
  // Following lines assume session.info.isLoggedIn === true

  // IRI used as client_id of the application, see: https://solidproject.org/TR/oidc#clientids-document
  const applicationID = 'https://projectron.example/';

  // create new application
  // fetch needs to take care of authentication
  const application = await Application.build(session.info.webId, applicationId, { fetch: session.fetch, randomUUID });

  // if application wasn't authorized it needs to be redirected to user's authorization agent
  if (!application.applicationRegistration) {
    window.location.href = application.authorizationRedirectUri;
  }

  // application provides list of all data owners
  // we can find one matching currently logged in user
  const user = application.dataOwners.find((agent) => agent.iri === session.info.webId);

  const projects = [];
  // agent has one or more data registrations
  for (const registration of user.selectRegistrations(Project.shapeTree)) {
    // registration provides async iterator of Data Instances from that data registration
    for await (const dataInstance of registration.dataInstances) {
      // data instance will provide RDFJS DatasetCore with all the data
      // one can create app specific instances
      projects.push(new Project(dataInstance));
    }
  }

  // DataInstance#delete
  const projectToDelete = projects.find(/* logic */);
  try {
    await projectToDelete.delete();
  } catch (e) {
    // handle error
  }

  // DataInstance#update
  const projectToUpdate = projects.find(/* logic */);
  projectToUpdate.name = 'Very very important thing';
  try {
    await projectToUpdate.update();
  } catch (e) {
    // handle error
  }

  // DataRegistrationProxy#newDataInstance
  const registration = user.selectRegistrations(Project.shapeTree).find(/* logic */);
  const newProject = new Project(registration.newDataInstance());
  newProject.name = 'Another thing';
  try {
    await newProject.update();
  } catch (e) {
    // handle error
  }

  // for inherited grants DataRegistrationProxy#newDataInstance parent data instance is required
  // for that reason also data instance acting as parent provides convienience method
  const projectToCreateTaskIn = projects.find(/* logic */);
  const newTask = new Task(projectToCreateTaskIn.newChildDataInstance(Task.shapeTree));
  newTask.name = 'some task';
  try {
    await newTask.update();
  } catch (e) {
    // handle error
  }
})();
```

## How it works

### Application

`Application.build(webId, applicationId, { fetch, randomUUID })` discovers the authorization agent for the WebID, the agent registration link, and the authorization redirect endpoint. Without an agent registration, `applicationRegistration` stays undefined and the app can send the user to `authorizationRedirectUri`. That URI carries the encoded `client_id`; `getShareUri(resourceIri)` also carries `resource`.

`refreshRegistration` re-reads the registration link and its `hasDataGrant` links after the authorization flow. The authorization callback returns to the app before the Temporal workflows finish the grant generation and the registration projection, so the registration link may not exist yet and the grant links may be stale. The method sends `cache: 'no-store'` so the browser or an intermediary cannot answer with the pre-grant representation. Callers poll until `getGranted` reports the grants.

`getDataOwnersAsync` fetches the grants and groups them by data owner. The synchronous `dataOwners` getter returns an empty array and is kept only for the old property shape; use the async accessor.

`resourceOwners` returns the data owner ids. `resourceServers(resourceOwner, scope)` returns the storages with a grant for that owner and shape tree. `resources(resourceServer, scope)` returns the data instance ids from the grant and records them in `parentMap`; it rejects `Inherited` grants because their instances come from the parent grant.

`canCreate`, `canCreateChild`, `canUpdate`, and `canDelete` check the matching grant for the `create`, `modify`, or `delete` access mode. `canCreateChild` uses the parent's resource server.

`iriForNew(resourceServer, scope)` mints an identifier through the identifier strategy and runs the creation plan for an empty resource plus containment. The caller writes the representation afterwards. `iriForChild(parentId, scope)` mints under the parent's resource server and records the child. `findParent` returns the recorded parent, and `discoverDescription` wraps the description-resource discovery helper.

### Grants and data instances

`getGranted` reports whether the application registration has any `hasDataGrant` links. `getAccessGrants` loads all grants.

`getDataInstanceIterator` yields data instance ids from a grant and dispatches on `scopeOfGrant`:

- `AllFromRegistry` loads the data registration and yields its `contains` entries.
- `SelectedFromRegistry` yields the grant's selected data instances.
- `Inherited` loads the parent grant, walks its instances, and finds the child instances through the parent shape tree's reference predicate.
- Any other scope throws.

The iterator lives in this package. The former data-model copy was removed; components use the authorization-agent SPARQL enumeration instead.

### Notifications

`NotificationManager.build(authnFetch, authorizationAgentIri)` discovers the Web Push service and its VAPID key.

`subscribeViaPush(subscription, topic)` posts a notification channel in JSON-LD to the service and returns the channel. It throws when no Web Push service is known. `unsubscribeFromPush(topic, channelId)` deletes the channel and returns whether the request succeeded.

`subscribeToResource(resourceId)` reads the resource's notification channel from its `Link` header and opens the stream. A resource is subscribed once; a second call returns immediately. The stream stays open until the network drops or the page closes, so setup does not wait for consumption. Each event is dispatched as a `notification` CustomEvent with `detail.type` (the RDF type) and `detail.object` (the ActivityStreams object). The first line is the initial state notification and is discarded.

## Known gaps

- `applicationRegistration` should be renamed.
- `iriForNew` should be renamed to `idForNew`.
- The notification stream map is not cleaned up on error or close, and the stream does not reconnect yet.
- The synchronous `dataOwners` getter is a compatibility stub; use `getDataOwnersAsync`.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
