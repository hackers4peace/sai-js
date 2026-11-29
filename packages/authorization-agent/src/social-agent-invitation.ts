import { dataModelContext } from '@hackers4peace/sai-data-model'
import type { SocialAgentInvitationData } from '@hackers4peace/sai-data-model'
import { putJsonLd, withContext } from '@hackers4peace/sai-utils'
import type { WhatwgFetch } from '@hackers4peace/sai-utils'

export async function putSocialAgentInvitation(
  data: SocialAgentInvitationData,
  fetch: WhatwgFetch
): Promise<void> {
  await putJsonLd(data.id, fetch, withContext(dataModelContext, data))
}

export async function setRegisteredAgent(
  data: SocialAgentInvitationData,
  fetch: WhatwgFetch,
  webId: string
): Promise<void> {
  data.registeredAgent = webId
  await putSocialAgentInvitation(data, fetch)
}
