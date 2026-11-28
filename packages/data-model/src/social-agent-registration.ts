import { frameNode, projectNode, required } from '@janeirodigital/interop-utils'
import type { LanguageMap } from '@janeirodigital/interop-utils'

import type { AgentRegistrationId } from './agent-registration.ts'
import { dataModelContext } from './context.ts'

type FramedSocialAgentRegistration = {
  id: string
  type?: Array<string>
  registeredAgent?: string
  hasDataGrant?: Array<string>
  hasAdminGrant?: Array<string>
  label?: LanguageMap
  note?: string
  reciprocalRegistration?: string
}

export type SocialAgentRegistrationId = AgentRegistrationId

export type SocialAgentRegistrationData = SocialAgentRegistrationId & {
  registeredAgent: string
  hasDataGrant?: Array<string>
  hasAdminGrant?: Array<string>
  label: LanguageMap
  note?: string
  reciprocalRegistration?: string
}

const SOCIAL_AGENT_REGISTRATION_TERMS = [
  'registeredAgent',
  'hasDataGrant',
  'hasAdminGrant',
  'label',
  'note',
  'reciprocalRegistration',
] as const

export type SocialAgentId = {
  id: string
  type: Array<string>
}

export async function fromJsonLd(doc: unknown, id: string): Promise<SocialAgentRegistrationData> {
  const framed = (await frameNode(
    doc,
    dataModelContext,
    id
  )) as unknown as FramedSocialAgentRegistration
  const node = projectNode(framed, SOCIAL_AGENT_REGISTRATION_TERMS)
  return {
    ...node,
    registeredAgent: required(node, 'registeredAgent'),
    label: node.label ?? {},
  }
}

export function getAdminGrantIris(data: SocialAgentRegistrationData): Array<string> {
  return data.hasAdminGrant ?? []
}
