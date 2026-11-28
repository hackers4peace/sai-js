import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import { ClientIdDocument } from '@janeirodigital/interop-data-model'
import type { ApplicationRegistrationData } from '@janeirodigital/interop-data-model'
import { loader } from '@janeirodigital/interop-utils'
const loadClientIdDocument = loader(ClientIdDocument.fromJsonLd)
import { Application, IRI, UnregisteredApplication } from '@janeirodigital/sai-api-messages'

import type { ResolvedContext } from './Context.js'
import {
  getApplicationRegistration as getApplicationRegistrationFromSparql,
  listContained,
  sparqlTransportFor,
} from './queries/org.js'

const buildApplicationProfile = async (
  ctx: ResolvedContext,
  registration: ApplicationRegistrationData
) => {
  const clientIdDocument = await loadClientIdDocument(
    registration.registeredAgent,
    ctx.session.fetch
  )
  return Application.make({
    id: IRI.make(registration.registeredAgent),
    name: clientIdDocument.clientName,
    logo: clientIdDocument.logoUri,
    accessNeedGroup: clientIdDocument.hasAccessNeedGroup,
    callbackEndpoint: clientIdDocument.callbackEndpoint,
  })
}
export const getApplications = async (ctx: ResolvedContext) => {
  const transport = sparqlTransportFor(ctx)
  const iris = await listContained(transport, ctx.registrySet.hasApplicationRegistry.id)
  const registrations = await Promise.all(
    iris.map((iri) => getApplicationRegistrationFromSparql(transport, iri))
  )
  const profiles: Array<Awaited<ReturnType<typeof buildApplicationProfile>>> = []
  for (const registration of registrations) {
    profiles.push(await buildApplicationProfile(ctx, registration))
  }
  return profiles
}

export const getUnregisteredApplication = async (agent: AuthorizationAgent, id: IRI) => {
  const { name, logo, callbackEndpoint, accessNeedGroup } = await loadClientIdDocument(
    id,
    agent.fetch
  ).then((doc) => ({
    name: doc.clientName,
    logo: doc.logoUri,
    callbackEndpoint: doc.callbackEndpoint,
    accessNeedGroup: doc.hasAccessNeedGroup,
  }))

  return UnregisteredApplication.make({
    id: IRI.make(id),
    name,
    logo,
    callbackEndpoint,
    accessNeedGroup,
  })
}
