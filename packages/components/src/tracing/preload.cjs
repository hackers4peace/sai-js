'use strict'

const hardDisabled =
  process.env.OTEL_SDK_DISABLED === 'true' || process.env.OTEL_TRACES_EXPORTER === 'none'
const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
const saiEndpoint = process.env.SAI_OTLP_ENDPOINT
if (!hardDisabled && (saiEndpoint || otlpEndpoint)) {
  try {
    const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http')
    const { UndiciInstrumentation } = require('@opentelemetry/instrumentation-undici')
    const { resourceFromAttributes } = require('@opentelemetry/resources')
    const { NodeSDK } = require('@opentelemetry/sdk-node')
    const { SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base')
    const { ATTR_SERVICE_NAME } = require('@opentelemetry/semantic-conventions')

    const serviceName = process.env.OTEL_SERVICE_NAME ?? 'sai-uas'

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
    const spanProcessor = new SimpleSpanProcessor(
      new (require('@opentelemetry/exporter-trace-otlp-http').OTLPTraceExporter)(
        saiEndpoint ? { url: `${saiEndpoint}/v1/traces` } : undefined
      )
    )
    globalThis[Symbol.for('sai.otel.temporalPluginConfig')] = { resource, spanProcessor }

    const skipSparqlStoreSpans = ['sai-registry', 'sai-data', 'sai-id'].includes(
      process.env.OTEL_SERVICE_NAME
    )

    const sdk = new NodeSDK({
      resource,
      spanProcessors: [spanProcessor],
      instrumentations: [
        new HttpInstrumentation({
          headersToSpanAttributes,
          ignoreOutgoingRequestHook: (options) =>
            skipSparqlStoreSpans && `${options.hostname ?? options.host ?? ''}`.includes('sparql'),
        }),
        new UndiciInstrumentation({
          headersToSpanAttributes: undiciHeadersToSpanAttributes,
          ignoreRequestHook: (request) => skipSparqlStoreSpans && request.origin.includes('sparql'),
        }),
      ],
    })
    sdk.start()

    globalThis[Symbol.for('sai.otel.tracerProvider')] =
      sdk._tracerProvider ?? require('@opentelemetry/api').trace.getTracerProvider()

    require('./http-capture.cjs').installHttpCapture()
  } catch (error) {
    console.warn(
      `[otel] failed to start OpenTelemetry for ${process.env.OTEL_SERVICE_NAME ?? 'sai-uas'}:`,
      error
    )
  }
}
