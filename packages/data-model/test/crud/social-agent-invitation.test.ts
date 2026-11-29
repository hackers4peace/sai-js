import { INTEROP } from '@hackers4peace/sai-utils'
import { describe, test } from 'vitest'

import { expect } from '../expect'

describe('build', () => {
  const snippetIri = 'https://auth.alice.example/some-inviation'
  const data = {
    capabilityUrl: 'https://auth.alice.example/some-secret-url',
    label: 'Yori',
    note: 'A cage fighter',
    type: [INTEROP.SocialAgentInvitation],
  }

  test('getters', async () => {
    const socialAgentInvitation = { id: snippetIri, ...data }
    expect(socialAgentInvitation.capabilityUrl).toBe(data.capabilityUrl)
    expect(socialAgentInvitation.label).toBe(data.label)
    expect(socialAgentInvitation.note).toBe(data.note)
  })

  test('setting registerAgent', async () => {
    const bobId = 'https://bob.example'
    const socialAgentInvitation = { id: snippetIri, ...data }
    socialAgentInvitation.registeredAgent = bobId
    expect(socialAgentInvitation.registeredAgent).toBe(bobId)
  })
})
