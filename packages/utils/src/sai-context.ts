import { INTEROP, LWS, ODRL, SAI, SHAPETREES } from './namespaces.ts'

export const SAI_CONTEXT_URI = 'https://www.w3.org/ns/solid/interop-context/v1'

export const saiContext = {
  '@context': {
    interop: 'http://www.w3.org/ns/solid/interop#',
    st: 'http://www.w3.org/ns/shapetrees#',
    sai: 'https://www.w3.org/ns/solid/sai#',

    owner: { '@id': INTEROP.dataOwner, '@type': '@id' },
    AccessProfile: INTEROP.AccessProfile,
    NeedBasedAccessRequest: INTEROP.NeedBasedAccessRequest,
    AccessNeed: INTEROP.AccessNeed,
    AccessRequired: INTEROP.AccessRequired,
    AccessOptional: INTEROP.AccessOptional,
    AdminGrant: INTEROP.AdminGrant,
    DataRegistration: INTEROP.DataRegistration,
    SocialAgent: INTEROP.SocialAgent,
    All: INTEROP.All,
    AllFromAgent: INTEROP.AllFromAgent,
    AllFromRegistry: INTEROP.AllFromRegistry,
    AllFromRole: INTEROP.AllFromRole,
    SelectedFromRegistry: INTEROP.SelectedFromRegistry,
    Inherited: INTEROP.Inherited,
    RegistrySet: INTEROP.RegistrySet,
    DataRegistry: INTEROP.DataRegistry,

    scopeOfGrant: { '@id': INTEROP.scopeOfGrant, '@type': '@id' },
    scopeOfAdminGrant: { '@id': INTEROP.scopeOfAdminGrant, '@type': '@id' },
    inheritsFromGrant: { '@id': INTEROP.inheritsFromGrant, '@type': '@id' },
    inheritsFromNeed: { '@id': INTEROP.inheritsFromNeed, '@type': '@id' },
    registeredShapeTree: { '@id': INTEROP.registeredShapeTree, '@type': '@id' },
    accessNeedGroup: { '@reverse': INTEROP.hasAccessNeed, '@type': '@id' },
    hasInheritingGrant: {
      '@reverse': INTEROP.inheritsFromGrant,
      '@type': '@id',
      '@container': '@set',
    },
    grants: { '@id': INTEROP.grants, '@type': '@id', '@container': '@set' },

    Agreement: ODRL.Agreement,
    Request: ODRL.Request,
    Asset: ODRL.Asset,
    AssetCollection: ODRL.AssetCollection,
    Storage: LWS.Storage,
    DataStorage: SAI.DataStorage,
    RegistryStorage: SAI.RegistryStorage,
    ShapeTree: SHAPETREES.ShapeTree,
  },
}
