/**
 * Deterministic student readiness, what-if, learning path, milestone,
 * closest-role ranking, and safe localStorage helpers.
 */

import type { SkillDemandItem, SkillTrendItem } from "./demand-api"
import { formatPercent, formatPercentagePoints } from "./findings"

export const STUDENT_TARGET_ROLE_STORAGE_KEY = "skillpath.student.targetRoleId"
export const STUDENT_PROFILE_STORAGE_KEY = "skillpath.student.profile.v1"

export function getStudentRoleTicksStorageKey(roleId: number | string): string {
  return `skillpath.student.skills.${roleId}`
}

export interface StudentProfileData {
  roleId: string
  skillIds: number[]
}

/**
 * Safely parses a JSON string into a normalized StudentProfileData object.
 * Returns null if the input is empty, invalid JSON, or does not match the expected object shape.
 */
export function parseStudentProfile(raw: string | null): StudentProfileData | null {
  if (!raw || typeof raw !== "string") return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    if (typeof obj.roleId !== "string" && typeof obj.roleId !== "number") {
      return null
    }
    if (!Array.isArray(obj.skillIds)) {
      return null
    }

    const roleId = String(obj.roleId).trim()
    const seen = new Set<number>()
    const skillIds: number[] = []
    for (const item of obj.skillIds) {
      const n = typeof item === "number" ? item : Number(item)
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n)
        skillIds.push(n)
      }
    }

    return { roleId, skillIds }
  } catch {
    return null
  }
}

export function readStudentProfile(): StudentProfileData | null {
  if (typeof window === "undefined") return null
  try {
    return parseStudentProfile(window.localStorage.getItem(STUDENT_PROFILE_STORAGE_KEY))
  } catch {
    return null
  }
}

export function writeStudentProfile(profile: StudentProfileData): boolean {
  if (typeof window === "undefined") return false
  try {
    const normalized: StudentProfileData = {
      roleId: String(profile.roleId || ""),
      skillIds: Array.from(
        new Set(profile.skillIds.filter((id) => Number.isInteger(id) && id > 0))
      ),
    }
    window.localStorage.setItem(
      STUDENT_PROFILE_STORAGE_KEY,
      JSON.stringify(normalized)
    )
    return true
  } catch {
    return false
  }
}

export function addSkillToSavedProfile(skillId: number): {
  added: boolean
  profile: StudentProfileData
} {
  const existing = readStudentProfile() ?? { roleId: "", skillIds: [] }
  if (!Number.isInteger(skillId) || skillId <= 0) {
    return { added: false, profile: existing }
  }
  if (existing.skillIds.includes(skillId)) {
    return { added: false, profile: existing }
  }
  const next: StudentProfileData = {
    roleId: existing.roleId,
    skillIds: [...existing.skillIds, skillId],
  }
  writeStudentProfile(next)
  return { added: true, profile: next }
}

export function resolveProfileFromUrlAndStorage(options: {
  urlRole: string | null
  urlSkills: string | null
  savedProfile: StudentProfileData | null
}): { roleId: string; rawSkillTokens: string[]; source: "url" | "saved" | "none" } {
  const hasUrlRole = Boolean(options.urlRole && options.urlRole.trim().length > 0)
  const hasUrlSkills = options.urlSkills !== null

  if (hasUrlRole || hasUrlSkills) {
    const roleId = (options.urlRole ?? options.savedProfile?.roleId ?? "").trim()
    const rawSkillTokens = options.urlSkills
      ? options.urlSkills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : (options.savedProfile?.skillIds ?? []).map(String)
    return { roleId, rawSkillTokens, source: "url" }
  }

  if (options.savedProfile && options.savedProfile.roleId) {
    return {
      roleId: options.savedProfile.roleId,
      rawSkillTokens: options.savedProfile.skillIds.map(String),
      source: "saved",
    }
  }

  return { roleId: "", rawSkillTokens: [], source: "none" }
}

export interface ReadinessComputation {
  readinessPct: number
  coveredSkills: SkillDemandItem[]
  missingSkills: SkillDemandItem[]
  coveredCount: number
  totalCount: number
  tickedShare: number
  totalShare: number
}

/**
 * Deterministic demand-weighted readiness percentage across listed top skills:
 * (sum of share for possessed skills) / (sum of share for all listed skills) * 100.
 */
export function computeReadinessMetrics(
  skills: SkillDemandItem[],
  possessedSkillIds: number[]
): ReadinessComputation {
  const possessedSet = new Set(possessedSkillIds)
  const totalCount = skills.length
  const totalShare = skills.reduce((sum, s) => sum + s.share, 0)
  const coveredSkills = skills.filter((s) => possessedSet.has(s.skillId))
  const missingSkills = skills.filter((s) => !possessedSet.has(s.skillId))
  const tickedShare = coveredSkills.reduce((sum, s) => sum + s.share, 0)
  const readinessPct = totalShare > 0 ? (tickedShare / totalShare) * 100 : 0

  return {
    readinessPct,
    coveredSkills,
    missingSkills,
    coveredCount: coveredSkills.length,
    totalCount,
    tickedShare,
    totalShare,
  }
}

/**
 * Exact readiness gain (in percentage points on 0..100) if candidateSkillId is added.
 * Uses the exact same formula as computeReadinessMetrics.
 */
export function computeWhatIfGainPts(
  skills: SkillDemandItem[],
  possessedSkillIds: number[],
  candidateSkillId: number
): number {
  if (possessedSkillIds.includes(candidateSkillId)) return 0
  const before = computeReadinessMetrics(skills, possessedSkillIds).readinessPct
  const after = computeReadinessMetrics(
    skills,
    [...possessedSkillIds, candidateSkillId]
  ).readinessPct
  return Math.max(0, after - before)
}

export interface LearningPathStop {
  id: "start" | "then" | "later"
  title: string
  subtitle: string
  items: SkillDemandItem[]
}

/**
 * Orders missing skills by employer demand share descending (ties broken by skillId ascending)
 * and groups them into up to three journey stops: "Start with these 3", "Then", "Later".
 */
export function groupLearningPath(
  missingSkills: SkillDemandItem[]
): LearningPathStop[] {
  const sorted = [...missingSkills].sort((a, b) => {
    if (b.share !== a.share) return b.share - a.share
    return a.skillId - b.skillId
  })

  const stops: LearningPathStop[] = []
  const startItems = sorted.slice(0, 3)
  const thenItems = sorted.slice(3, 8)
  const laterItems = sorted.slice(8)

  if (startItems.length > 0) {
    stops.push({
      id: "start",
      title: "Start with these 3",
      subtitle: "Highest share of employer postings you can close first",
      items: startItems,
    })
  }
  if (thenItems.length > 0) {
    stops.push({
      id: "then",
      title: "Then",
      subtitle: "Strong secondary requirements to broaden fit",
      items: thenItems,
    })
  }
  if (laterItems.length > 0) {
    stops.push({
      id: "later",
      title: "Later",
      subtitle: "Additional role skills to round out your profile",
      items: laterItems,
    })
  }

  return stops
}

export interface ClosestRoleCandidate {
  roleId: number
  name: string
  sector: string
  readinessPct: number
  coveredCount: number
  totalCount: number
  status: "ok" | "error"
}

/**
 * Ranks roles by readinessPct descending, then alphabetically by name, then roleId ascending.
 */
export function rankClosestRoles<T extends ClosestRoleCandidate>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (b.readinessPct !== a.readinessPct) {
      return b.readinessPct - a.readinessPct
    }
    const nameCmp = a.name.localeCompare(b.name)
    if (nameCmp !== 0) return nameCmp
    return a.roleId - b.roleId
  })
}

export const MILESTONE_THRESHOLDS = [25, 50, 75, 100] as const

export const HOVER_ENTER_DELAY_MS = 60
export const GROUP_LEAVE_DELAY_MS = 150
export const TOUCH_PREVIEW_HOLD_MS = 450

/**
 * Detects the highest milestone crossed strictly upwards (prevPct < threshold <= nextPct)
 * that has not already been celebrated in this session.
 */
export function detectCrossedMilestone(
  prevPct: number,
  nextPct: number,
  celebrated: ReadonlySet<number>
): number | null {
  if (nextPct <= prevPct) return null

  let crossed: number | null = null
  for (const threshold of MILESTONE_THRESHOLDS) {
    if (prevPct < threshold && nextPct >= threshold && !celebrated.has(threshold)) {
      crossed = threshold
    }
  }
  return crossed
}

/**
 * Updates milestone toast and re-arm state after a user-initiated skill tick/untick.
 * Never call on initial page load or role change.
 * - Upward crossing: triggers the highest newly crossed threshold not yet celebrated.
 * - Downward change: immediately dismisses any active milestone toast if readiness fell below it,
 *   and re-arms any threshold that readiness is now strictly below so it can fire again later.
 */
export function updateMilestonesOnUserChange(params: {
  prevPct: number
  nextPct: number
  activeMilestone: number | null
  celebrated: ReadonlySet<number>
}): { activeMilestone: number | null; nextCelebrated: Set<number> } {
  const { prevPct, nextPct, activeMilestone, celebrated } = params
  const nextCelebrated = new Set<number>(celebrated)

  if (nextPct < prevPct) {
    for (const threshold of MILESTONE_THRESHOLDS) {
      if (nextPct < threshold) {
        nextCelebrated.delete(threshold)
      }
    }
    const nextActive =
      activeMilestone !== null && nextPct < activeMilestone ? null : activeMilestone
    return { activeMilestone: nextActive, nextCelebrated }
  }

  if (nextPct > prevPct) {
    const crossed = detectCrossedMilestone(prevPct, nextPct, nextCelebrated)
    if (crossed !== null) {
      nextCelebrated.add(crossed)
      return { activeMilestone: crossed, nextCelebrated }
    }
  }

  return { activeMilestone, nextCelebrated }
}

export interface HoverIntentController {
  pointerEnterChip: (skillId: number) => void
  pointerLeaveGroup: () => void
  focusChip: (skillId: number) => void
  blurChip: (skillId: number) => void
  clearNow: () => void
  dispose: () => void
}

/**
 * Hover-intent controller for skill chips:
 * - Waits 60 ms on pointer enter before setting preview (avoids accidental skim flicker).
 * - Waits 150 ms after leaving the entire chip group before clearing (smooth movement between chips).
 * - Keyboard focus sets immediately; blur clears immediately.
 */
export function createHoverIntentController(
  onPreviewChange: (skillId: number | null) => void,
  timers: {
    setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>
    clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void
  } = {}
): HoverIntentController {
  const setTimer = timers.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms))
  const clearTimer = timers.clearTimeoutFn ?? ((id) => clearTimeout(id))

  let enterTimer: ReturnType<typeof setTimeout> | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | null = null
  let currentId: number | null = null

  const cancelEnter = () => {
    if (enterTimer !== null) {
      clearTimer(enterTimer)
      enterTimer = null
    }
  }

  const cancelLeave = () => {
    if (leaveTimer !== null) {
      clearTimer(leaveTimer)
      leaveTimer = null
    }
  }

  const setPreview = (next: number | null) => {
    if (currentId !== next) {
      currentId = next
      onPreviewChange(next)
    }
  }

  return {
    pointerEnterChip(skillId: number) {
      cancelLeave()
      cancelEnter()
      enterTimer = setTimer(() => {
        enterTimer = null
        setPreview(skillId)
      }, HOVER_ENTER_DELAY_MS)
    },
    pointerLeaveGroup() {
      cancelEnter()
      cancelLeave()
      leaveTimer = setTimer(() => {
        leaveTimer = null
        setPreview(null)
      }, GROUP_LEAVE_DELAY_MS)
    },
    focusChip(skillId: number) {
      cancelEnter()
      cancelLeave()
      setPreview(skillId)
    },
    blurChip(skillId: number) {
      cancelEnter()
      if (currentId === skillId) {
        setPreview(null)
      }
    },
    clearNow() {
      cancelEnter()
      cancelLeave()
      setPreview(null)
    },
    dispose() {
      cancelEnter()
      cancelLeave()
    },
  }
}

/**
 * Second-person headline sentence summarizing student readiness for a role.
 */
export function buildStudentReadinessSentence(params: {
  readinessPct: number
  roleName?: string
  coveredCount: number
  totalCount: number
}): string {
  const { readinessPct, roleName, coveredCount, totalCount } = params
  if (!roleName || totalCount === 0) {
    return "Select a target role to see how your skills compare with employer postings."
  }
  const rounded = Math.round(readinessPct)
  return `You are ${rounded}% ready for ${roleName}: ${coveredCount} of the top ${totalCount} skills.`
}

/**
 * Plain-language reason sentence for one skill in the learning path.
 */
export function buildLearningStepReason(
  skill: SkillDemandItem,
  trend?: SkillTrendItem,
  lowSample?: boolean
): string {
  const shareText = formatPercent(skill.share)
  if (trend) {
    const ppText = formatPercentagePoints(trend.change)
    const dir =
      trend.change > 0.0005
        ? `rising ${ppText}`
        : trend.change < -0.0005
        ? `declining ${ppText}`
        : "steady demand"
    return lowSample
      ? `Appears in ${shareText} of postings, ${dir} (low sample).`
      : `Appears in ${shareText} of postings, ${dir}.`
  }
  return lowSample
    ? `Appears in ${shareText} of postings (low sample).`
    : `Appears in ${shareText} of postings.`
}

/**
 * Plain-language headline sentence summarizing closest matching role.
 */
export function buildClosestRoleHeadline(
  rankedRoles: ClosestRoleCandidate[]
): string {
  const okRoles = rankedRoles.filter((r) => r.status === "ok")
  if (okRoles.length === 0) {
    return "Comparing your selected skills against every tracked role."
  }
  const best = okRoles[0]
  if (best.readinessPct <= 0) {
    return "Tick or select skills to see which roles match your background best."
  }
  return `Your skills fit ${best.name} best (${Math.round(best.readinessPct)}%).`
}
