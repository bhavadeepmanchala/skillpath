export interface DemandSummary {
  totalPostings: number
  totalSkills: number
  totalRoles: number
  totalDistricts: number
  totalCourses: number
  latestMonth: string
  latestMonthPostings: number
  synthetic: boolean
}

export interface SkillDemandItem {
  skillId: number
  name: string
  category: string
  postingsWithSkill: number
  share: number
  confirmedCount?: number
  disputedCount?: number
  confidence?: number
}

export interface DemandSkillsResponse {
  from: string
  to: string
  roleId: number | null
  districtId: number | null
  totalPostingsInScope: number
  skills: SkillDemandItem[]
}

export interface TrendPoint {
  month: string
  postingsWithSkill: number
  postingsTotal: number
  share: number
}

export interface SkillTrendResponse {
  skillId: number
  name: string
  roleId: number | null
  districtId: number | null
  points: TrendPoint[]
}

export interface DistrictDemandItem {
  districtId: number
  name: string
  state: string
  postings: number
}

export interface DistrictDemandResponse {
  from: string
  to: string
  districts: DistrictDemandItem[]
}

export interface TrendWindowRange {
  from: string
  to: string
}

export interface SkillTrendItem {
  skillId: number
  name: string
  category: string
  shareLatest: number
  sharePrevious: number
  change: number
  relativeGrowth: number | null
  postingsLatest: number
  postingsPrevious: number
}

export interface DemandTrendsResponse {
  window: number
  minPostings: number
  roleId: number | null
  districtId: number | null
  latestWindow: TrendWindowRange
  previousWindow: TrendWindowRange
  rising: SkillTrendItem[]
  declining: SkillTrendItem[]
}

export const LOW_SAMPLE_THRESHOLD = 30

export function isLowSample(
  latestWindowPostings: number | undefined | null,
  threshold: number = LOW_SAMPLE_THRESHOLD
): boolean {
  if (latestWindowPostings === undefined || latestWindowPostings === null) return false
  return latestWindowPostings < threshold
}

export const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL ||
  process.env.BACKEND_URL ||
  "http://127.0.0.1:8080"

export async function fetchDemandSummary(): Promise<DemandSummary> {
  const res = await fetch(`${BACKEND_URL}/api/demand/summary`, {
    cache: "no-store",
  })
  if (!res.ok) {
    throw new Error(`Demand summary failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchTopSkills(params?: {
  roleId?: number | null
  districtId?: number | null
  from?: string
  to?: string
  limit?: number
}): Promise<DemandSkillsResponse> {
  const searchParams = new URLSearchParams()
  if (params?.roleId != null) {
    searchParams.set("role", String(params.roleId))
  }
  if (params?.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  if (params?.from) {
    searchParams.set("from", params.from)
  }
  if (params?.to) {
    searchParams.set("to", params.to)
  }
  if (params?.limit != null) {
    searchParams.set("limit", String(params.limit))
  }

  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/demand/skills${query ? `?${query}` : ""}`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Demand skills failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchSkillTrend(
  skillId: number,
  params?: {
    districtId?: number | null
    from?: string
    to?: string
  }
): Promise<SkillTrendResponse> {
  const searchParams = new URLSearchParams()
  if (params?.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  if (params?.from) {
    searchParams.set("from", params.from)
  }
  if (params?.to) {
    searchParams.set("to", params.to)
  }

  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/demand/skills/${skillId}/trend${
    query ? `?${query}` : ""
  }`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Skill trend failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchDistricts(params?: {
  from?: string
  to?: string
}): Promise<DistrictDemandResponse> {
  const searchParams = new URLSearchParams()
  if (params?.from) {
    searchParams.set("from", params.from)
  }
  if (params?.to) {
    searchParams.set("to", params.to)
  }

  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/demand/districts${query ? `?${query}` : ""}`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Districts demand failed with status ${res.status}`)
  }
  return res.json()
}

const trendsResponseCache = new Map<string, DemandTrendsResponse>()
const trendsInFlight = new Map<string, Promise<DemandTrendsResponse>>()
let backendReadyConfirmed = false
let readinessProbeInFlight: Promise<boolean> | null = null

async function isBackendReadyForTrends(): Promise<boolean> {
  if (backendReadyConfirmed) return true
  if (readinessProbeInFlight) return readinessProbeInFlight

  readinessProbeInFlight = (async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/ready`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      })
      if (res.status === 404) {
        backendReadyConfirmed = true
        return true
      }
      if (!res.ok) {
        return false
      }
      const data = (await res.json()) as { ready?: boolean }
      if (data && data.ready === true) {
        backendReadyConfirmed = true
        return true
      }
      return false
    } catch {
      // Network offline: fall through so caller surfaces normal ErrorState
      return true
    } finally {
      readinessProbeInFlight = null
    }
  })()

  return readinessProbeInFlight
}

function createEmptyTrendsResponse(
  roleId: number | null | undefined,
  districtId: number | null | undefined,
  window: number
): DemandTrendsResponse {
  return {
    window,
    minPostings: LOW_SAMPLE_THRESHOLD,
    roleId: roleId ?? null,
    districtId: districtId ?? null,
    latestWindow: { from: "", to: "" },
    previousWindow: { from: "", to: "" },
    rising: [],
    declining: [],
  }
}

export async function fetchDemandTrends(params?: {
  districtId?: number | null
  roleId?: number | null
  window?: number
  limit?: number
}): Promise<DemandTrendsResponse> {
  const searchParams = new URLSearchParams()
  if (params?.districtId != null && Number.isFinite(params.districtId) && params.districtId > 0) {
    searchParams.set("district", String(params.districtId))
  }
  if (params?.roleId != null && Number.isFinite(params.roleId) && params.roleId > 0) {
    searchParams.set("role", String(params.roleId))
  }
  const safeWindow =
    params?.window != null && Number.isFinite(params.window)
      ? Math.max(1, Math.min(9, Math.round(params.window)))
      : undefined
  if (safeWindow != null) {
    searchParams.set("window", String(safeWindow))
  }
  const safeLimit =
    params?.limit != null && Number.isFinite(params.limit)
      ? Math.max(1, Math.round(params.limit))
      : undefined
  if (safeLimit != null) {
    searchParams.set("limit", String(safeLimit))
  }

  const query = searchParams.toString()
  const cached = trendsResponseCache.get(query)
  if (cached) return cached

  const existing = trendsInFlight.get(query)
  if (existing) return existing

  const promise = (async (): Promise<DemandTrendsResponse> => {
    const ready = await isBackendReadyForTrends()
    if (!ready) {
      return createEmptyTrendsResponse(params?.roleId, params?.districtId, safeWindow ?? 3)
    }

    const url = `${BACKEND_URL}/api/demand/trends${query ? `?${query}` : ""}`
    const res = await fetch(url, { cache: "no-store" })
    if (!res.ok) {
      throw new Error(`Demand trends failed with status ${res.status}`)
    }
    const payload = (await res.json()) as DemandTrendsResponse
    trendsResponseCache.set(query, payload)
    return payload
  })().finally(() => {
    trendsInFlight.delete(query)
  })

  trendsInFlight.set(query, promise)
  return promise
}

export interface RoleItem {
  id: number
  name: string
  sector: string
}

export interface CourseItem {
  id: number
  name: string
  sector: string
  durationWeeks: number
  skillCount: number
  linkedRoleCount: number
}

export interface SkillShareItem {
  skillId: number
  name: string
  demandShare: number
  taughtLevel?: string | null
  requiredLevel?: string | null
  levelTooLow?: boolean
}

export interface CourseAlignmentResponse {
  courseId: number
  courseName: string
  roleId: number
  roleName: string
  districtId: number | null
  windowMonths: number
  topN: number
  postingsInScope: number
  roleLinkedToCourse: boolean
  coverageScore: number
  coveredSkills: SkillShareItem[]
  missingSkills: SkillShareItem[]
}

export interface CourseOversupplyItem {
  courseId: number
  courseName: string
  districtId: number
  districtName: string
  year: number
  seats: number
  trainers: number
  linkedRoleCount: number
  postingsInWindow: number
  estimatedOpenings: number | null
  oversupplyRatio: number | null
  oversupplied: boolean
  lowSample: boolean
  obsolete?: boolean
  coverage?: number
  keySkillTrend?: number
  keySkillCount?: number
  fallingSkillCount?: number
}

export interface FlagsResponse {
  windowMonths: number
  windowStart: string
  windowEnd: string
  scalingFactor: number
  oversupplyThreshold: number
  minOpenings: number
  obsoleteCoverageThreshold?: number
  items: CourseOversupplyItem[]
}

export interface SkillGapItem {
  name: string
  demand_share: number
  course_coverage: number
  growth_factor: number
  gap_score: number
}

export interface SkillItem {
  id: number
  name: string
  category: string
  aliases: string[]
}

export async function fetchSkills(): Promise<SkillItem[]> {
  const res = await fetch(`${BACKEND_URL}/api/skills`, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Skills failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchRoles(): Promise<RoleItem[]> {
  const res = await fetch(`${BACKEND_URL}/api/roles`, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Roles failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchCourses(): Promise<CourseItem[]> {
  const res = await fetch(`${BACKEND_URL}/api/courses`, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Courses failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchCourseAlignment(
  courseId: number,
  params: {
    roleId: number
    districtId?: number | null
    topN?: number
    windowMonths?: number
  }
): Promise<CourseAlignmentResponse> {
  const searchParams = new URLSearchParams()
  searchParams.set("role", String(params.roleId))
  if (params.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  if (params.topN != null) {
    searchParams.set("topN", String(params.topN))
  }
  if (params.windowMonths != null) {
    searchParams.set("windowMonths", String(params.windowMonths))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/courses/${courseId}/alignment${
    query ? `?${query}` : ""
  }`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(
      `Course alignment for course ${courseId} failed with status ${res.status}`
    )
  }
  return res.json()
}

export async function fetchBulkCourseAlignments(
  params: {
    roleId: number
    districtId?: number | null
    topN?: number
    windowMonths?: number
  },
  signal?: AbortSignal
): Promise<CourseAlignmentResponse[]> {
  const searchParams = new URLSearchParams()
  searchParams.set("role", String(params.roleId))
  if (params.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  if (params.topN != null) {
    searchParams.set("topN", String(params.topN))
  }
  if (params.windowMonths != null) {
    searchParams.set("windowMonths", String(params.windowMonths))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/alignment/courses${query ? `?${query}` : ""}`
  const res = await fetch(url, { cache: "no-store", signal })
  if (!res.ok) {
    throw new Error(`Bulk course alignment failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchFlags(params?: {
  districtId?: number | null
  minOpenings?: number
}): Promise<FlagsResponse> {
  const searchParams = new URLSearchParams()
  if (params?.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  if (params?.minOpenings != null) {
    searchParams.set("minOpenings", String(params.minOpenings))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/flags${query ? `?${query}` : ""}`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Flags failed with status ${res.status}`)
  }
  return res.json()
}

export async function fetchSkillGaps(
  params?: { districtId?: number | null },
  signal?: AbortSignal
): Promise<SkillGapItem[]> {
  const searchParams = new URLSearchParams()
  if (params?.districtId != null) {
    searchParams.set("district", String(params.districtId))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/alignment/gaps${query ? `?${query}` : ""}`
  const res = await fetch(url, {
    cache: "no-store",
    signal,
  })
  if (!res.ok) {
    throw new Error(`Skill gaps failed with status ${res.status}`)
  }
  return res.json()
}

export interface DistrictPlanSkillRecommendation {
  skillId: number
  skillName: string
  latestShare: number
  previousShare: number
  trend: number
  relativeGrowth: number
  score?: number
  postingsLatest: number
}

export type DistrictPlanAction = "REDUCE" | "REVISE" | "EXPAND" | "KEEP"

export interface DistrictPlanCourseItem {
  courseId: number
  courseName: string
  seats: number
  trainers: number
  estimatedOpenings: number | null
  ratio: number | null
  coverage: number
  keySkillTrend: number
  oversupplied: boolean
  obsolete: boolean
  actions: string[]
  reasons: string[]
  recommendedSeats: number
  seatChange: number
  trainersNeeded: number
  trainerChange: number
  add: DistrictPlanSkillRecommendation[]
  retire: DistrictPlanSkillRecommendation[]
}

export interface DistrictPlanCounts {
  reduce: number
  revise: number
  expand: number
  keep: number
}

export interface DistrictPlanTotals {
  totalSeats: number
  totalRecommendedSeats: number
  totalTrainers: number
  totalTrainersNeeded: number
  trainerChange: number
}

export interface DistrictPlanConfig {
  targetRatio: number
  expandBelowRatio: number
  reviseCoverageThreshold: number
  reviseMaxSkills: number
  seatsPerTrainer: number
  minOpenings: number
}

export interface DistrictPlanResponse {
  districtId: number
  districtName: string
  items: DistrictPlanCourseItem[]
  counts: DistrictPlanCounts
  totals: DistrictPlanTotals
  synthetic: boolean
  config: DistrictPlanConfig
}

export class DistrictPlanNotReadyError extends Error {
  readonly status = 503
  readonly retryAfter: number

  constructor(message: string = "Data is still loading, try again shortly", retryAfter: number = 5) {
    super(message)
    this.name = "DistrictPlanNotReadyError"
    this.retryAfter = retryAfter
  }
}

export class DistrictNotFoundError extends Error {
  readonly status = 404

  constructor(message: string = "District not found") {
    super(message)
    this.name = "DistrictNotFoundError"
  }
}

export async function fetchDistrictPlan(
  districtId: number
): Promise<DistrictPlanResponse> {
  const url = `${BACKEND_URL}/api/districts/${districtId}/plan`
  const res = await fetch(url, { cache: "no-store" })

  if (res.status === 503) {
    const retryAfterHeader = res.headers.get("Retry-After")
    const retryAfter = retryAfterHeader ? parseInt(retryAfterHeader, 10) : 5
    let msg = "Data is still loading, try again shortly"
    try {
      const data = await res.json()
      if (data.message) msg = data.message
    } catch {}
    throw new DistrictPlanNotReadyError(msg, isNaN(retryAfter) ? 5 : retryAfter)
  }

  if (res.status === 404) {
    let msg = "District not found"
    try {
      const data = await res.json()
      if (data.message) msg = data.message
    } catch {}
    throw new DistrictNotFoundError(msg)
  }

  if (!res.ok) {
    throw new Error(`District plan failed with status ${res.status}`)
  }

  return res.json()
}

export interface CourseSuggestionRoleItem {
  roleId: number
  roleName: string
  openings: number
  supply: number
  unmet: number
}

export interface CourseSuggestionItem {
  courseId: number
  courseName: string
  coverage: number
  openings: number
  supply: number
  unmetOpenings: number
  score: number
  suggestedSeats: number
  trainersNeeded: number
  roles: CourseSuggestionRoleItem[]
}

export interface CourseSuggestionsResponse {
  districtId: number
  districtName: string
  windowMonths: number
  latestOfferingYear: number
  candidateCount: number
  insufficientDataCount: number
  items: CourseSuggestionItem[]
  synthetic: boolean
}

export async function fetchCourseSuggestions(
  districtId: number,
  signal?: AbortSignal
): Promise<CourseSuggestionsResponse> {
  const url = `${BACKEND_URL}/api/districts/${districtId}/course-suggestions`
  const res = await fetch(url, { cache: "no-store", signal })

  if (res.status === 503) {
    const retryAfterHeader = res.headers.get("Retry-After")
    const retryAfter = retryAfterHeader ? parseInt(retryAfterHeader, 10) : 5
    let msg = "Data is still loading, try again shortly"
    try {
      const data = await res.json()
      if (data.message) msg = data.message
    } catch {}
    throw new DistrictPlanNotReadyError(msg, isNaN(retryAfter) ? 5 : retryAfter)
  }

  if (res.status === 404) {
    let msg = "District not found"
    try {
      const data = await res.json()
      if (data.message) msg = data.message
    } catch {}
    throw new DistrictNotFoundError(msg)
  }

  if (!res.ok) {
    throw new Error(`Course suggestions failed with status ${res.status}`)
  }

  return res.json()
}

export interface CourseRecommendationItem {
  skillId: number
  skillName: string
  latestShare: number
  previousShare: number
  trend: number
  relativeGrowth: number
  score?: number | null
  postingsLatest: number
}

export interface CourseRecommendationsResponse {
  courseId: number
  courseName: string
  districtId: number | null
  latestWindow: TrendWindowRange | null
  previousWindow: TrendWindowRange | null
  maxItems: number
  minShareForAdd: number
  retireMinDecline: number
  retireMaxShare: number
  minPostings: number
  windowMonths: number
  add: CourseRecommendationItem[]
  retire: CourseRecommendationItem[]
}

export class CourseRecommendationNotFoundError extends Error {
  readonly status = 404

  constructor(message: string = "Course or district not found") {
    super(message)
    this.name = "CourseRecommendationNotFoundError"
  }
}

export async function fetchCourseRecommendations(
  courseId: number,
  districtId?: number | null
): Promise<CourseRecommendationsResponse> {
  const searchParams = new URLSearchParams()
  if (districtId != null) {
    searchParams.set("district", String(districtId))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/courses/${courseId}/recommendations${
    query ? `?${query}` : ""
  }`
  const res = await fetch(url, { cache: "no-store" })

  if (res.status === 404) {
    let msg = "Course or district not found"
    try {
      const data = await res.json()
      if (data.message) msg = data.message
      else if (data.error) msg = data.error
    } catch {}
    throw new CourseRecommendationNotFoundError(msg)
  }

  if (!res.ok) {
    throw new Error(
      `Course recommendations for course ${courseId} failed with status ${res.status}`
    )
  }

  return res.json()
}

export interface ValidationRequest {
  roleId: number
  skillId: number
  status: "CONFIRMED" | "DISPUTED" | string
  note?: string | null
}

export interface ValidationResponse {
  id: number
  roleId: number
  skillId: number
  status: string
  note: string | null
  confidence: number
}

export interface ValidationSummaryItem {
  roleId: number
  skillId: number
  confirmedCount: number
  disputedCount: number
  confidence: number
}

export class ValidationApiError extends Error {
  status: number
  data?: any
  retryAfterSeconds?: number

  constructor(
    status: number,
    message: string,
    data?: any,
    retryAfterSeconds?: number
  ) {
    super(message)
    this.name = "ValidationApiError"
    this.status = status
    this.data = data
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export async function fetchValidations(params?: {
  roleId?: number | null
  skillId?: number | null
}): Promise<ValidationSummaryItem[]> {
  const searchParams = new URLSearchParams()
  if (params?.roleId != null) {
    searchParams.set("role", String(params.roleId))
  }
  if (params?.skillId != null) {
    searchParams.set("skill", String(params.skillId))
  }
  const query = searchParams.toString()
  const url = `${BACKEND_URL}/api/validations${query ? `?${query}` : ""}`
  const res = await fetch(url, { cache: "no-store" })
  if (!res.ok) {
    throw new Error(`Validations fetch failed with status ${res.status}`)
  }
  return res.json()
}

export async function createValidation(
  request: ValidationRequest,
  apiKey?: string
): Promise<ValidationResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }
  if (apiKey != null && apiKey.trim() !== "") {
    headers["X-Employer-Key"] = apiKey.trim()
  }

  let res: Response
  try {
    res = await fetch(`${BACKEND_URL}/api/validations`, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
    })
  } catch (err: any) {
    throw new ValidationApiError(0, err?.message || "Network error. Failed to reach the server.")
  }

  if (!res.ok) {
    let msg = `Validation failed with status ${res.status}`
    let errData: any = null
    try {
      errData = await res.json()
      if (errData?.message) msg = errData.message
      else if (errData?.error) msg = errData.error
    } catch {}
    const retryHeader = res.headers.get("Retry-After")
    const parsedRetry = retryHeader ? parseInt(retryHeader, 10) : NaN
    const retryAfterSeconds = !isNaN(parsedRetry) ? parsedRetry : undefined
    throw new ValidationApiError(res.status, msg, errData, retryAfterSeconds)
  }

  return res.json()
}


