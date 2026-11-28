import { lwsV1Context } from './lws-v1-context.ts'
import { INTEROP, LWS, ODRL } from './namespaces.ts'
import { odrlContext } from './odrl-context.ts'
import { saiContext } from './sai-context.ts'

export const ODRL_ID_JAG_CONTEXT =
  'https://www.w3.org/ns/solid/interop-context/v1/odrl-id-jag-context'

export const accessClaimTerms = {
  '@version': 1.1,
  type: { '@id': '@type', '@container': '@set' },
  access: { '@id': LWS.access, '@container': '@set' },
  permission: { '@id': ODRL.permission, '@container': '@set' },
  action: { '@id': ODRL.action, '@type': '@vocab', '@container': '@set' },
  target: { '@id': ODRL.target },
  source: { '@id': ODRL.source, '@type': '@id', '@container': '@set' },
  assigner: { '@id': ODRL.assigner, '@type': '@id' },
  assignee: { '@id': ODRL.assignee, '@type': '@id' },
  uid: { '@id': ODRL.uid, '@type': '@id' },
  profile: { '@id': ODRL.profile, '@type': '@vocab' },
  owner: { '@id': INTEROP.dataOwner, '@type': '@id' },
  storage: { '@id': LWS.storage, '@type': '@id' },
  registeredShapeTree: { '@id': INTEROP.registeredShapeTree, '@type': '@id' },
  hasDataRegistration: { '@id': INTEROP.hasDataRegistration, '@type': '@id' },
  scopeOfGrant: { '@id': INTEROP.scopeOfGrant, '@type': '@vocab' },
} as const

export const odrlAccessContext = {
  ...lwsV1Context['@context'],
  ...odrlContext['@context'],
  ...saiContext['@context'],
  ...accessClaimTerms,
}

export const odrlIdJagContext = {
  '@context': odrlAccessContext,
}
