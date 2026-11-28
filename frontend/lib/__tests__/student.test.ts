import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  parseStudentProfile,
  resolveProfileFromUrlAndStorage,
  computeReadinessMetrics,
  computeWhatIfGainPts,
  groupLearningPath,
  rankClosestRoles,
  detectCrossedMilestone,
  updateMilestonesOnUserChange,
  createHoverIntentController,
  HOVER_ENTER_DELAY_MS,
  GROUP_LEAVE_DELAY_MS,
  buildStudentReadinessSentence,
  buildLearningStepReason,
  buildClosestRoleHeadline,
} from "../student"
import type { SkillDemandItem } from "../demand-api"

const SAMPLE_SKILLS: SkillDemandItem[] = [
  { skillId: 1, name: "SQL", category: "Data", postingsWithSkill: 500, share: 0.5 },
  { skillId: 2, name: "Python", category: "Languages", postingsWithSkill: 400, share: 0.4 },
  { skillId: 3, name: "Docker", category: "DevOps", postingsWithSkill: 100, share: 0.1 },
  { skillId: 4, name: "Git", category: "Tools", postingsWithSkill: 100, share: 0.1 },
  { skillId: 5, name: "Linux", category: "Systems", postingsWithSkill: 80, share: 0.08 },
]

describe("computeReadinessMetrics and computeWhatIfGainPts", () => {
  it("computes demand-weighted readiness percentage accurately", () => {
    // Total share = 0.5 + 0.4 + 0.1 + 0.1 + 0.08 = 1.18
    // Ticked [1] = 0.5 -> 0.5 / 1.18 * 100 = 42.37288...
    const metrics = computeReadinessMetrics(SAMPLE_SKILLS, [1])
    expect(metrics.coveredCount).toBe(1)
    expect(metrics.totalCount).toBe(5)
    expect(metrics.readinessPct).toBeCloseTo((0.5 / 1.18) * 100, 6)
  })

  it("what-if gain equals the exact readiness difference when ticking that skill", () => {
    const before = computeReadinessMetrics(SAMPLE_SKILLS, [1]).readinessPct
    const after = computeReadinessMetrics(SAMPLE_SKILLS, [1, 2]).readinessPct
    const delta = computeWhatIfGainPts(SAMPLE_SKILLS, [1], 2)
    expect(delta).toBeCloseTo(after - before, 8)
    expect(computeWhatIfGainPts(SAMPLE_SKILLS, [1], 1)).toBe(0)
  })
})

describe("groupLearningPath", () => {
  it("sorts descending by share with deterministic skillId tie-break and groups into 3 stops", () => {
    const manySkills: SkillDemandItem[] = Array.from({ length: 10 }, (_, idx) => ({
      skillId: 10 - idx,
      name: `Skill ${10 - idx}`,
      category: "Tech",
      postingsWithSkill: 100,
      share: idx < 2 ? 0.5 : (10 - idx) * 0.02, // tie on id 10 and id 9 -> id 9 comes first
    }))

    const stops = groupLearningPath(manySkills)
    expect(stops.map((s) => s.title)).toEqual(["Start with these 3", "Then", "Later"])
    expect(stops[0].items.map((i) => i.skillId)).toEqual([9, 10, 8])
    expect(stops[1].items).toHaveLength(5)
    expect(stops[2].items).toHaveLength(2)
  })
})

describe("rankClosestRoles", () => {
  it("ranks roles by readinessPct descending, then name, then roleId", () => {
    const ranked = rankClosestRoles([
      { roleId: 3, name: "Zulu Role", sector: "IT", readinessPct: 40, coveredCount: 2, totalCount: 15, status: "ok" },
      { roleId: 1, name: "Backend Developer", sector: "IT", readinessPct: 65, coveredCount: 5, totalCount: 15, status: "ok" },
      { roleId: 2, name: "Alpha Role", sector: "IT", readinessPct: 40, coveredCount: 2, totalCount: 15, status: "ok" },
    ])
    expect(ranked.map((r) => r.roleId)).toEqual([1, 2, 3])
    expect(buildClosestRoleHeadline(ranked)).toBe("Your skills fit Backend Developer best (65%).")
  })
})

describe("detectCrossedMilestone and updateMilestonesOnUserChange", () => {
  it("triggers only when crossing upwards, dismisses if readiness drops below threshold, and re-arms", () => {
    const celebrated = new Set<number>()
    expect(detectCrossedMilestone(20, 24.9, celebrated)).toBeNull()
    expect(detectCrossedMilestone(20, 26, celebrated)).toBe(25)

    // User ticks up from 20 -> 26 -> celebrates 25
    const step1 = updateMilestonesOnUserChange({
      prevPct: 20,
      nextPct: 26,
      activeMilestone: null,
      celebrated,
    })
    expect(step1.activeMilestone).toBe(25)
    expect(step1.nextCelebrated.has(25)).toBe(true)

    // No change / role initial load simulation: equal prevPct and nextPct never fires
    const noChange = updateMilestonesOnUserChange({
      prevPct: 50,
      nextPct: 50,
      activeMilestone: null,
      celebrated: new Set(),
    })
    expect(noChange.activeMilestone).toBeNull()

    // User unticks from 26 -> 18: immediately dismisses toast AND re-arms 25
    const step2 = updateMilestonesOnUserChange({
      prevPct: 26,
      nextPct: 18,
      activeMilestone: 25,
      celebrated: step1.nextCelebrated,
    })
    expect(step2.activeMilestone).toBeNull()
    expect(step2.nextCelebrated.has(25)).toBe(false)

    // Re-crossing 18 -> 27 fires 25 again after re-arming
    const step3 = updateMilestonesOnUserChange({
      prevPct: 18,
      nextPct: 27,
      activeMilestone: null,
      celebrated: step2.nextCelebrated,
    })
    expect(step3.activeMilestone).toBe(25)
  })
})

describe("createHoverIntentController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("debounces pointer enter (60ms), keeps preview across chips inside group, and clears after group leave (150ms)", () => {
    const calls: Array<number | null> = []
    const ctrl = createHoverIntentController((id) => calls.push(id))

    // Enter chip 1: nothing until 60ms
    ctrl.pointerEnterChip(1)
    vi.advanceTimersByTime(HOVER_ENTER_DELAY_MS - 1)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([1])

    // Moving to chip 2 within the group never emits null
    ctrl.pointerLeaveGroup()
    vi.advanceTimersByTime(50)
    ctrl.pointerEnterChip(2)
    vi.advanceTimersByTime(HOVER_ENTER_DELAY_MS)
    expect(calls).toEqual([1, 2])

    // Leaving the whole group clears after 150ms
    ctrl.pointerLeaveGroup()
    vi.advanceTimersByTime(GROUP_LEAVE_DELAY_MS - 1)
    expect(calls).toEqual([1, 2])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([1, 2, null])

    // Keyboard focus sets immediately, blur clears immediately
    ctrl.focusChip(3)
    expect(calls).toEqual([1, 2, null, 3])
    ctrl.blurChip(3)
    expect(calls).toEqual([1, 2, null, 3, null])

    ctrl.dispose()
  })
})

describe("parseStudentProfile and URL priority resolution", () => {
  it("handles empty, malformed JSON, wrong shapes, and deduplicates numeric skillIds", () => {
    expect(parseStudentProfile(null)).toBeNull()
    expect(parseStudentProfile("")).toBeNull()
    expect(parseStudentProfile("{bad json")).toBeNull()
    expect(parseStudentProfile("[]")).toBeNull()
    expect(parseStudentProfile(JSON.stringify({ roleId: null, skillIds: [] }))).toBeNull()
    expect(parseStudentProfile(JSON.stringify({ roleId: "2", skillIds: "not-array" }))).toBeNull()

    expect(
      parseStudentProfile(JSON.stringify({ roleId: "4", skillIds: [1, "2", 2, -5, "bad", 9] }))
    ).toEqual({ roleId: "4", skillIds: [1, 2, 9] })
  })

  it("gives URL params priority over saved localStorage profile", () => {
    const saved = { roleId: "3", skillIds: [10, 11] }
    const fromUrl = resolveProfileFromUrlAndStorage({
      urlRole: "5",
      urlSkills: "1,2",
      savedProfile: saved,
    })
    expect(fromUrl).toEqual({ roleId: "5", rawSkillTokens: ["1", "2"], source: "url" })

    const fromSaved = resolveProfileFromUrlAndStorage({
      urlRole: null,
      urlSkills: null,
      savedProfile: saved,
    })
    expect(fromSaved).toEqual({ roleId: "3", rawSkillTokens: ["10", "11"], source: "saved" })
  })
})

describe("student deterministic sentences", () => {
  it("builds readable readiness and step reason sentences", () => {
    expect(
      buildStudentReadinessSentence({
        readinessPct: 42.4,
        roleName: "Backend Developer",
        coveredCount: 6,
        totalCount: 15,
      })
    ).toBe("You are 42% ready for Backend Developer: 6 of the top 15 skills.")

    expect(
      buildLearningStepReason(
        { skillId: 1, name: "Kubernetes", category: "DevOps", postingsWithSkill: 100, share: 0.31 },
        {
          skillId: 1,
          name: "Kubernetes",
          category: "DevOps",
          shareLatest: 0.31,
          sharePrevious: 0.29,
          change: 0.02,
          relativeGrowth: 0.068,
          postingsLatest: 120,
          postingsPrevious: 110,
        },
        false
      )
    ).toBe("Appears in 31% of postings, rising +2.0 pp.")
  })
})
