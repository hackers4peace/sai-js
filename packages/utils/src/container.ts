const AUXILIARY_PATH = /\.(?:acr|acl|meta)$/

export function isAuxiliaryResource(iri: string): boolean {
  return AUXILIARY_PATH.test(iri.split(/[?#]/u)[0])
}

export const LWS_CONTAINER_LINK = '<https://www.w3.org/ns/lws#Container>; rel="type"'
