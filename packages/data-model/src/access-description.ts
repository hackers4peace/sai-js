import type { LanguageMap } from '@hackers4peace/sai-utils'

export type AccessDescriptionId = {
  id: string
  type: Array<string>
}

export type AccessDescriptionData = AccessDescriptionId & {
  label: LanguageMap
  definition?: LanguageMap
}
