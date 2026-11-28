import type { Span, Tracer, TracerProvider } from '@opentelemetry/api'
import { SpanStatusCode, context, trace } from '@opentelemetry/api'

const TRACER_PROVIDER_KEY: symbol = Symbol.for('sai.otel.tracerProvider')

export function setSharedTracerProvider(provider: TracerProvider | undefined): void {
  ;(globalThis as Record<symbol, unknown>)[TRACER_PROVIDER_KEY] = provider
}

export function sharedTracer(name: string): Tracer {
  const provider = (globalThis as Record<symbol, unknown>)[TRACER_PROVIDER_KEY] as
    | TracerProvider
    | undefined
  return provider ? provider.getTracer(name) : trace.getTracer(name)
}

export async function withSpan<T>(
  tracerName: string,
  spanName: string,
  fn: (span: Span) => Promise<T>
): Promise<T> {
  const span = sharedTracer(tracerName).startSpan(spanName)
  try {
    return await context.with(trace.setSpan(context.active(), span), () => fn(span))
  } catch (error: unknown) {
    span.recordException(error as Error)
    span.setStatus({ code: SpanStatusCode.ERROR })
    throw error
  } finally {
    span.end()
  }
}
