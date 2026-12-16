// SAI web client plugin for Journey Mesh jobs.
// Mirrors `@sai-playground/vendor-sai/web/plugin` (journey-mesh/vendor-sai/src/web.ts)
// so the UJG jobs do not depend on the playground workspace.
import type { WebJourneyClient } from '@journey-mesh/platform-web'
import { webClientContract, webEntryTarget } from '@journey-mesh/platform-web'
import type { ClientPlugin } from '@journey-mesh/plugin'
import {
  defineClientPlugin,
  knownOptions,
  optionsObject,
  requiredString,
} from '@journey-mesh/plugin'
import type { ClientBindingOptions } from '@journey-mesh/plugin/client'
import {
  bindingForOperation,
  clientBindings,
  parseClientBindings,
  transitionValueForOperation,
  validateConfiguredOperations,
} from '@journey-mesh/plugin/client'

export function saiWebClient(options: ClientBindingOptions<string>): WebJourneyClient {
  const config = clientBindings(options, {
    application: 'SAI',
    validateEntry(route) {
      if (!route.startsWith('/') || route.startsWith('//')) {
        throw new Error('SAI entries must be relative paths starting with one /')
      }
    },
  })
  return Object.freeze({
    name: '@sai-playground/vendor-sai/web',
    version: '0.1.0',
    resolveEntry(operation) {
      const binding = bindingForOperation(config, operation)
      return webEntryTarget(new URL(binding.entry, binding.touchpoint.baseURL).href)
    },
    resolveTransitionValue(operation) {
      return transitionValueForOperation(config, operation)
    },
  })
}

export const journeyMeshPlugin: ClientPlugin<
  ClientBindingOptions<string>,
  WebJourneyClient
> = defineClientPlugin({
  kind: 'client',
  clientContract: webClientContract,
  parse(options, context): ClientBindingOptions<string> {
    knownOptions(options, ['touchpoints', 'users', 'entries', 'transitionValues'])
    validateConfiguredOperations(options, context.operations)
    const entries = Object.fromEntries(
      Object.entries(optionsObject(options.entries, 'entries')).map(([id, value]) => [
        id,
        requiredString(value, `entries.${id}`),
      ])
    )
    const config = { ...parseClientBindings(options), entries }
    saiWebClient(config)
    return config
  },
  create: saiWebClient,
})
