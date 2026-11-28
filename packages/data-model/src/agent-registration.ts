export type AgentRegistrationId = {
  id: string
  type: Array<string>
}

export type AgentRegistrationData = AgentRegistrationId & {
  registeredAgent: string
  hasDataGrant?: Array<string>
}

export function getAccessGrantIris(data: AgentRegistrationData): Array<string> {
  return data.hasDataGrant ?? []
}
