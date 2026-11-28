import { createRequire } from 'node:module'

import type { NodeSDK } from '@opentelemetry/sdk-node'

import { setTemporalPluginConfig } from './otel-state.js'

export async function initNodeTracing(serviceName: string): Promise<NodeSDK | undefined> {
  if (process.env.OTEL_SDK_DISABLED === 'true' || process.env.OTEL_TRACES_EXPORTER === 'none') {
    return undefined
  }
  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  const saiEndpoint = process.env.SAI_OTLP_ENDPOINT
  if (!saiEndpoint && !otlpEndpoint) {
    return undefined
  }

  try {
    const [
      { NodeSDK },
      { SimpleSpanProcessor },
      { HttpInstrumentation },
      { UndiciInstrumentation },
      { resourceFromAttributes },
      { ATTR_SERVICE_NAME },
    ] = await Promise.all([
      import('@opentelemetry/sdk-node'),
      import('@opentelemetry/sdk-trace-base'),
      import('@opentelemetry/instrumentation-http'),
      import('@opentelemetry/instrumentation-undici'),
      import('@opentelemetry/resources'),
      import('@opentelemetry/semantic-conventions'),
    ])

    const resource = resourceFromAttributes({ [ATTR_SERVICE_NAME]: serviceName })

    const requestHeaders = [
      'authorization',
      'cookie',
      'content-type',
      'accept',
      'if-none-match',
      'link',
    ]
    const responseHeaders = ['link', 'content-type', 'location', 'vary']
    const captureHeaders = process.env.OTEL_CAPTURE_HEADERS === 'true'
    const headersToSpanAttributes = captureHeaders
      ? {
          client: { requestHeaders, responseHeaders },
          server: { requestHeaders, responseHeaders },
        }
      : undefined
    const undiciHeadersToSpanAttributes = captureHeaders
      ? { requestHeaders, responseHeaders }
      : undefined

    const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http')
    const spanProcessor = new SimpleSpanProcessor(
      new OTLPTraceExporter(saiEndpoint ? { url: `${saiEndpoint}/v1/traces` } : undefined)
    )
    setTemporalPluginConfig({ resource, spanProcessor })

    const sdk = new NodeSDK({
      resource,
      spanProcessors: [spanProcessor],
      instrumentations: [
        new HttpInstrumentation({ headersToSpanAttributes }),
        new UndiciInstrumentation({
          headersToSpanAttributes: undiciHeadersToSpanAttributes,
        }),
      ],
    })
    sdk.start()
    createRequire(import.meta.url)('../../src/tracing/http-capture.cjs').installHttpCapture()
    return sdk
  } catch (error) {
    console.warn(`[otel] failed to start OpenTelemetry for ${serviceName}:`, error)
    return undefined
  }
}
