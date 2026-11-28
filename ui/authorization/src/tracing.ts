import { WebSdk } from '@effect/opentelemetry'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base'

import { getRuntimeConfig } from './runtime-config'

function tracesUrl(): string {
  const { otlpBaseUrl } = getRuntimeConfig()
  return new URL(`${otlpBaseUrl}/v1/traces`, window.location.origin).toString()
}

export const UiTracingLive = WebSdk.layer(() => ({
  resource: { serviceName: 'sai-ui' },
  spanProcessor: new BatchSpanProcessor(new OTLPTraceExporter({ url: tracesUrl() })),
}))
