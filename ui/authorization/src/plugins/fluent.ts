import { FluentBundle } from '@fluent/bundle'
import { createFluentVue } from 'fluent-vue'

// @ts-expect-error Vite loads .ftl locale files as strings
import enMessages from '../locales/en.ftl'

const enBundle = new FluentBundle('en')
enBundle.addResource(enMessages)

export const fluent = createFluentVue({
  bundles: [enBundle],
})
