import {
  ACL,
  ACP,
  AS,
  INTEROP,
  LDP,
  LWS,
  OIDC,
  SHAPETREES,
  SKOS,
  SOLID,
  createVocabulary,
  odrlAccessContext,
} from '@janeirodigital/interop-utils'
import type { JsonLdContext } from '@janeirodigital/interop-utils'

const NFO = createVocabulary(
  'http://www.semanticdesktop.org/ontologies/2007/03/22/nfo#',
  'fileName'
)

const iriTermDef = (
  ns: any,
  name: string,
  { set = false }: { set?: boolean } = {}
): Record<string, string> => ({
  '@id': ns[name],
  '@type': '@id',
  ...(set ? { '@container': '@set' } : {}),
})

export const dataModelContext: JsonLdContext = {
  '@version': 1.1,
  id: '@id',

  type: { '@id': '@type', '@container': '@set' },

  grantee: iriTermDef(INTEROP, 'grantee'),
  grantedBy: iriTermDef(INTEROP, 'grantedBy'),
  dataOwner: iriTermDef(INTEROP, 'dataOwner'),
  registeredShapeTree: iriTermDef(INTEROP, 'registeredShapeTree'),
  hasDataRegistration: iriTermDef(INTEROP, 'hasDataRegistration'),
  hasStorage: iriTermDef(INTEROP, 'hasStorage'),
  scopeOfGrant: iriTermDef(INTEROP, 'scopeOfGrant'),
  scopeOfAdminGrant: iriTermDef(INTEROP, 'scopeOfAdminGrant'),
  scopeOfAuthorization: iriTermDef(INTEROP, 'scopeOfAuthorization'),
  satisfiesAccessNeed: iriTermDef(INTEROP, 'satisfiesAccessNeed'),
  satisfiesAccessRequest: iriTermDef(INTEROP, 'satisfiesAccessRequest'),
  inheritsFromGrant: iriTermDef(INTEROP, 'inheritsFromGrant'),
  inheritsFromAuthorization: iriTermDef(INTEROP, 'inheritsFromAuthorization'),
  inheritsFromNeed: iriTermDef(INTEROP, 'inheritsFromNeed'),
  required: iriTermDef(INTEROP, 'accessNecessity'),
  hasAccessNeed: iriTermDef(INTEROP, 'hasAccessNeed', { set: true }),
  hasAccessNeedGroup: iriTermDef(INTEROP, 'hasAccessNeedGroup'),
  capabilityUrl: iriTermDef(INTEROP, 'hasCapabilityUrl'),
  registeredAgent: iriTermDef(INTEROP, 'registeredAgent'),
  hasDataGrant: iriTermDef(INTEROP, 'hasDataGrant', { set: true }),
  hasAdminGrant: iriTermDef(INTEROP, 'hasAdminGrant', { set: true }),
  hasSocialAgentRegistry: iriTermDef(INTEROP, 'hasSocialAgentRegistry'),
  hasApplicationRegistry: iriTermDef(INTEROP, 'hasApplicationRegistry'),
  hasInvitationRegistry: iriTermDef(INTEROP, 'hasInvitationRegistry'),
  members: iriTermDef(INTEROP, 'hasMember', { set: true }),
  reciprocalRegistration: iriTermDef(INTEROP, 'reciprocalRegistration'),
  hasAuthorizationRegistry: iriTermDef(INTEROP, 'hasAuthorizationRegistry'),
  hasGrantRegistry: iriTermDef(INTEROP, 'hasGrantRegistry'),
  hasRoleRegistry: iriTermDef(INTEROP, 'hasRoleRegistry'),
  hasDataRegistry: iriTermDef(INTEROP, 'hasDataRegistry', { set: true }),
  hasActivityRegistry: iriTermDef(INTEROP, 'hasActivityRegistry'),
  hasAccessRequestRegistry: iriTermDef(INTEROP, 'hasAccessRequestRegistry'),
  callbackEndpoint: iriTermDef(INTEROP, 'hasAuthorizationCallbackEndpoint'),

  as: 'https://www.w3.org/ns/activitystreams#',
  actor: iriTermDef(AS, 'actor'),
  target: iriTermDef(AS, 'target'),
  object: iriTermDef(AS, 'object'),
  createdAt: { '@id': INTEROP.createdAt },

  Activity: { '@id': INTEROP.Activity },
  AccessRequestArchived: { '@id': INTEROP.AccessRequestArchived },
  AccessRequestGranted: { '@id': INTEROP.AccessRequestGranted },
  InvitationAccepted: { '@id': INTEROP.InvitationAccepted },
  InvitationCreated: { '@id': INTEROP.InvitationCreated },
  AgentRegistrationAdded: { '@id': INTEROP.AgentRegistrationAdded },
  AdminAuthorizationGranted: { '@id': INTEROP.AdminAuthorizationGranted },
  AdminAuthorizationRevoked: { '@id': INTEROP.AdminAuthorizationRevoked },
  AuthorizationDenied: { '@id': INTEROP.AuthorizationDenied },
  AuthorizationGranted: { '@id': INTEROP.AuthorizationGranted },
  AuthorizationRevoked: { '@id': INTEROP.AuthorizationRevoked },
  NeedBasedAccessRequest: { '@id': INTEROP.NeedBasedAccessRequest },
  NeedBasedAccessRequestReceived: { '@id': INTEROP.NeedBasedAccessRequestReceived },
  NeedBasedAccessRequestSent: { '@id': INTEROP.NeedBasedAccessRequestSent },
  RoleMembershipChanged: { '@id': INTEROP.RoleMembershipChanged },
  RoleDeleted: { '@id': INTEROP.RoleDeleted },
  RoleCreated: { '@id': INTEROP.RoleCreated },
  DelegatedGrantsUpdated: { '@id': INTEROP.DelegatedGrantsUpdated },
  ActivityCompleted: { '@id': INTEROP.ActivityCompleted },

  accessMode: iriTermDef(INTEROP, 'accessMode', { set: true }),
  hasDataInstance: iriTermDef(INTEROP, 'hasDataInstance', { set: true }),

  hasInheritingGrant: {
    '@reverse': INTEROP.inheritsFromGrant,
    '@type': '@id',
    '@container': '@set',
  },
  hasInheritingAuthorization: {
    '@reverse': INTEROP.inheritsFromAuthorization,
    '@type': '@id',
    '@container': '@set',
  },
  hasInheritingNeed: {
    '@reverse': INTEROP.inheritsFromNeed,
    '@type': '@id',
    '@container': '@set',
  },

  contains: iriTermDef(LDP, 'contains', { set: true }),
  lwsContains: iriTermDef(LWS, 'contains', { set: true }),
  lwsPartOf: iriTermDef(LWS, 'partOf'),

  shape: iriTermDef(SHAPETREES, 'shape'),
  describesInstance: iriTermDef(SHAPETREES, 'describesInstance'),
  expectsType: iriTermDef(SHAPETREES, 'expectsType'),
  hasShapeTree: iriTermDef(SHAPETREES, 'hasShapeTree'),
  viaPredicate: iriTermDef(SHAPETREES, 'viaPredicate'),
  references: { '@id': SHAPETREES.references, '@container': '@set' },
  descriptionLanguages: { '@id': SHAPETREES.usesLanguage, '@container': '@set' },

  label: { '@id': SKOS.prefLabel, '@container': '@language' },
  definition: { '@id': SKOS.definition, '@container': '@language' },
  note: { '@id': SKOS.note },

  oidcIssuer: iriTermDef(SOLID, 'oidcIssuer'),
  clientName: { '@id': OIDC.client_name },
  logoUri: iriTermDef(OIDC, 'logo_uri'),

  fileName: { '@id': NFO.fileName },
}

export const accessContext = odrlAccessContext

export const grantContext = accessContext
export const lwsGrantContext = accessContext

export const acrContext: JsonLdContext = {
  '@version': 1.1,
  id: '@id',
  type: { '@id': '@type', '@container': '@set' },

  Read: { '@id': ACL.Read },
  Write: { '@id': ACL.Write },
  Control: { '@id': ACL.Control },

  resource: iriTermDef(ACP, 'resource'),
  accessControl: iriTermDef(ACP, 'accessControl', { set: true }),
  memberAccessControl: iriTermDef(ACP, 'memberAccessControl', { set: true }),
  agent: iriTermDef(ACP, 'agent'),
  client: iriTermDef(ACP, 'client'),
  allow: iriTermDef(ACP, 'allow', { set: true }),

  apply: { '@id': ACP.apply, '@container': '@set' },
  anyOf: { '@id': ACP.anyOf, '@container': '@set' },

  AccessControlResource: { '@id': ACP.AccessControlResource },
  AccessControl: { '@id': ACP.AccessControl },
  Policy: { '@id': ACP.Policy },
  Matcher: { '@id': ACP.Matcher },
}
