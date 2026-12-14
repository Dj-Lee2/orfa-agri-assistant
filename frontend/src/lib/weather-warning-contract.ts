import type { WeatherWarnings } from '../types/dashboard'

export function warningApplicabilityGroups(warnings: WeatherWarnings) {
  return {
    matched: warnings.warnings.filter((item) => item.matched),
    unknown: warnings.warnings.filter((item) => item.applicability === 'unknown'),
  }
}