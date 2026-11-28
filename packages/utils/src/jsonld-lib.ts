import * as jsonldNs from 'jsonld'

export const jsonld = (jsonldNs as unknown as { default?: typeof jsonldNs }).default ?? jsonldNs
