import { dataModelContext } from '@janeirodigital/interop-data-model'
import type {
  AgentAndClient,
  ApplicationRegistrationData,
  ApplicationRegistryData,
} from '@janeirodigital/interop-data-model'
import { INTEROP, createResource, mintResource, withContext } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

import { setAcr } from './agent-registration.ts'
import { findApplicationRegistration as findApplicationRegistrationFromSparql } from './sparql.ts'
import type { SparqlTransport } from './sparql.ts'
import type { DataModelDependencies } from './types.ts'

export async function ensureApplicationRegistration(
  applicationRegistry: ApplicationRegistryData,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  creator: AgentAndClient,
  registeredAgent: string
): Promise<void> {
  const existing = await findApplicationRegistrationFromSparql(
    transport,
    applicationRegistry.id,
    registeredAgent
  )
  if (existing) {
    return
  }
  await registerApplication(applicationRegistry, deps, creator, registeredAgent)
}

export async function registerApplication(
  applicationRegistry: ApplicationRegistryData,
  deps: DataModelDependencies,
  creator: AgentAndClient,
  registeredAgent: string
): Promise<ApplicationRegistrationData> {
  const iri = await mintResource(applicationRegistry.id, deps)
  const registration: ApplicationRegistrationData = {
    id: iri,
    type: [INTEROP.ApplicationRegistration],
    registeredAgent,
    hasDataGrant: [],
    granted: false,
  }
  await createApplicationRegistration(applicationRegistry, registration, deps.fetch)
  await setAcr(registration, deps.fetch, creator, {
    agent: creator.agent,
    client: registeredAgent,
  })
  return registration
}

export async function createApplicationRegistration(
  registry: ApplicationRegistryData,
  data: ApplicationRegistrationData,
  fetch: WhatwgFetch
): Promise<void> {
  await createResource(registry.id, data.id, { fetch }, true, withContext(dataModelContext, data))
}
