/**
 * Parses and validates the `?district=` query parameter for District Plan preselection.
 * Only positive integers present in the loaded districts catalog are accepted.
 */
export function resolveDistrictQueryParam(
  rawParam: string | null | undefined,
  districts: readonly { districtId: number }[]
): string {
  if (!rawParam) return ""
  const trimmed = rawParam.trim()
  if (!/^\d+$/.test(trimmed)) return ""
  const numericId = Number(trimmed)
  if (!Number.isSafeInteger(numericId) || numericId <= 0) return ""
  if (!districts.some((d) => d.districtId === numericId)) return ""
  return String(numericId)
}
