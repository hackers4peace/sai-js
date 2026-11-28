import type { Resource } from '@opentelemetry/resources'
import type { SpanProcessor } from '@opentelemetry/sdk-trace-base'

const KEY: symbol = Symbol.for('sai.otel.temporalPluginConfig')

export interface TemporalPluginConfig {
  resource: Resource
  spanProcessor: SpanProcessor
}

export function temporalPluginConfig(): TemporalPluginConfig | undefined {
  return (globalThis as Record<symbol, unknown>)[KEY] as TemporalPluginConfig | undefined
}

export function setTemporalPluginConfig(config: TemporalPluginConfig | undefined): void {
  ;(globalThis as Record<symbol, unknown>)[KEY] = config
}

export { setSharedTracerProvider, sharedTracer, withSpan } from '@janeirodigital/interop-utils'
