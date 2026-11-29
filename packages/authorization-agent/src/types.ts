import type { IdentifierStrategyResolver, WhatwgFetch } from '@hackers4peace/sai-utils'

export interface DataModelDependencies {
  fetch: WhatwgFetch
  randomUUID: () => string
  identifierStrategies?: IdentifierStrategyResolver
}
