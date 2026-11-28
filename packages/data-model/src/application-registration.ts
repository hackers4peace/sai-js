import { frameNode, projectNode, required } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

type FramedApplicationRegistration = {
  id: string
  type?: Array<string>
  registeredAgent?: string
  hasDataGrant: Array<string>
}

const APPLICATION_REGISTRATION_TERMS = ['registeredAgent', 'hasDataGrant'] as const

export type ApplicationRegistrationId = {
  id: string
  type: Array<string>
}

export type ApplicationRegistrationData = ApplicationRegistrationId & {
  registeredAgent: string
  hasDataGrant: Array<string>
  granted: boolean
}

export type ApplicationId = {
  id: string
  type: Array<string>
}

export async function fromJsonLd(doc: unknown, id: string): Promise<ApplicationRegistrationData> {
  const framed = (await frameNode(doc, dataModelContext, id, {
    terms: APPLICATION_REGISTRATION_TERMS,
  })) as unknown as FramedApplicationRegistration
  const node = projectNode(framed, APPLICATION_REGISTRATION_TERMS)
  return {
    ...node,
    registeredAgent: required(node, 'registeredAgent'),
    granted: node.hasDataGrant.length > 0,
  }
}
