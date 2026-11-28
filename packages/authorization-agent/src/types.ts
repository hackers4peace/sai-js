import type { IdentifierStrategyResolver, WhatwgFetch } from '@janeirodigital/interop-utils'

export interface DataModelDependencies {
  fetch: WhatwgFetch
  randomUUID: () => string
  identifierStrategies?: IdentifierStrategyResolver
}
