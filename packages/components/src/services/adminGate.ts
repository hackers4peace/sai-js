import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import { getAdminGrantIris } from '@janeirodigital/interop-data-model'
import type { SocialAgentRegistrationData } from '@janeirodigital/interop-data-model'
import { ForbiddenHttpError } from '@solid/community-server'
import type { CredentialsExtractor, HttpRequest } from '@solid/community-server'

import type { SessionManager } from '../SessionManager.js'

export function orgWebIdFromPath(targetPath: string): string {
  const pathname = targetPath.split(/[?#]/u, 1)[0]
  const segment = pathname.slice(pathname.lastIndexOf('/') + 1)
  if (!segment) {
    throw new ForbiddenHttpError('missing org webId in path')
  }
  return Buffer.from(segment, 'base64url').toString('utf8')
}

export async function requireOrgAdmin(
  sessionManager: SessionManager,
  credentialsExtractor: CredentialsExtractor,
  request: HttpRequest,
  orgWebId: string
): Promise<AuthorizationAgent> {
  const credentials = await credentialsExtractor.handleSafe(request)
  if (!credentials.agent) {
    throw new ForbiddenHttpError('this endpoint requires credentials')
  }
  let orgSession: AuthorizationAgent
  let registration: SocialAgentRegistrationData | undefined
  try {
    orgSession = await sessionManager.getSession(orgWebId)
    registration = await orgSession.findSocialAgentRegistration(credentials.agent.webId)
  } catch {
    throw new ForbiddenHttpError(`not an admin of ${orgWebId}`)
  }
  if (!registration || getAdminGrantIris(registration).length === 0) {
    throw new ForbiddenHttpError(`not an admin of ${orgWebId}`)
  }
  return orgSession
}
