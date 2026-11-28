import { frameNode, projectNode } from '@janeirodigital/interop-utils'
import type { LanguageMap } from '@janeirodigital/interop-utils'

import { dataModelContext } from './context.ts'

type FramedSocialAgentInvitation = {
  id: string
  type?: Array<string>
  capabilityUrl?: string
  label?: LanguageMap
  note?: string
  registeredAgent?: string
}

export type SocialAgentInvitationId = {
  id: string
  type: Array<string>
}

export type SocialAgentInvitationData = SocialAgentInvitationId & {
  capabilityUrl: string
  label: LanguageMap
  note?: string
  registeredAgent?: string
}

const SOCIAL_AGENT_INVITATION_TERMS = ['capabilityUrl', 'label', 'note', 'registeredAgent'] as const

export async function fromJsonLd(doc: unknown, id: string): Promise<SocialAgentInvitationData> {
  const framed = (await frameNode(
    doc,
    dataModelContext,
    id
  )) as unknown as FramedSocialAgentInvitation
  const node = projectNode(framed, SOCIAL_AGENT_INVITATION_TERMS)
  return {
    ...node,
    capabilityUrl: node.capabilityUrl ?? '',
    label: node.label ?? {},
  }
}
