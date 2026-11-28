import type { LanguageMap } from '@janeirodigital/interop-utils'

export type AccessDescriptionId = {
  id: string
  type: Array<string>
}

export type AccessDescriptionData = AccessDescriptionId & {
  label: LanguageMap
  definition?: LanguageMap
}
