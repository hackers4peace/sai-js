export type DataAuthorizationStructure = {
  accessNeed: string
  scopeOfAuthorization: string
  dataOwner?: string
  hasDataRegistration?: string
  hasDataInstance?: Array<string>
}

export type AuthorizationStructure = {
  grantee: string
  hasAccessNeedGroup?: string
  granted: boolean
  dataAuthorizations?: Array<DataAuthorizationStructure>
}

export type ShareDataInstanceStructure = {
  applicationId: string
  resource: string
  accessMode: Array<string>
  children: Array<{
    shapeTree: string
    accessMode: Array<string>
  }>
  agents: Array<string>
}
