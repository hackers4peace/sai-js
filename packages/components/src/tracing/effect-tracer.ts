import { Resource, Tracer } from '@effect/opentelemetry'
import { context, trace } from '@opentelemetry/api'
import { Effect, Layer } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

import { temporalPluginConfig } from './otel-state.js'

export function withEffectTracing<A, E>(
  program: EffectType<A, E>,
  serviceName: string
): EffectType<A, E> {
  const config = temporalPluginConfig()
  if (!config) {
    return program
  }
  const layers = Layer.provide(Tracer.layerGlobal, Resource.layer({ serviceName }))
  const provided = Effect.provide(program, layers)
  const otelSpan = trace.getSpan(context.active())
  if (!otelSpan) {
    return provided
  }
  return Tracer.withSpanContext(otelSpan.spanContext())(provided)
}
