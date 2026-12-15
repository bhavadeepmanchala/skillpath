import { describe, it, expect, vi, afterEach } from "vitest"
import {
  fetchBulkCourseAlignments,
  fetchSkillGaps,
  type CourseAlignmentResponse,
  type SkillGapItem,
} from "../demand-api"

describe("fetchBulkCourseAlignments", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("fetches bulk alignments with role and optional district/topN/windowMonths", async () => {
    const mockPayload: CourseAlignmentResponse[] = [
      {
        courseId: 1,
        courseName: "Cloud Mastery",
        roleId: 2,
        roleName: "Cloud Architect",
        districtId: 5,
        windowMonths: 3,
        topN: 15,
        postingsInScope: 120,
        roleLinkedToCourse: true,
        coverageScore: 75.5,
        coveredSkills: [{ skillId: 10, name: "Kubernetes", demandShare: 0.4 }],
        missingSkills: [{ skillId: 11, name: "Terraform", demandShare: 0.2 }],
      },
    ]

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockPayload,
    })
    vi.stubGlobal("fetch", fetchMock)

    const result = await fetchBulkCourseAlignments({
      roleId: 2,
      districtId: 5,
      topN: 15,
      windowMonths: 3,
    })

    expect(result).toEqual(mockPayload)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]
    expect(calledUrl).toContain("/api/alignment/courses?")
    expect(calledUrl).toContain("role=2")
    expect(calledUrl).toContain("district=5")
    expect(calledUrl).toContain("topN=15")
    expect(calledUrl).toContain("windowMonths=3")
    expect(calledInit).toEqual({ cache: "no-store", signal: undefined })
  })

  it("throws an error on non-OK HTTP status", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
    })
    vi.stubGlobal("fetch", fetchMock)

    await expect(fetchBulkCourseAlignments({ roleId: 2 })).rejects.toThrow(
      "Bulk course alignment failed with status 400"
    )
  })

  it("propagates abort when AbortController aborts the request", async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"))
          return
        }
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"))
        })
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const promise = fetchBulkCourseAlignments({ roleId: 2 }, controller.signal)
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: "AbortError" })
  })
})

describe("fetchSkillGaps", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("fetches national and district-scoped skill gaps", async () => {
    const mockGaps: SkillGapItem[] = [
      {
        name: "Kubernetes",
        demand_share: 0.35,
        course_coverage: 0.2,
        growth_factor: 1.4,
        gap_score: 0.392,
      },
    ]

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockGaps,
    })
    vi.stubGlobal("fetch", fetchMock)

    const national = await fetchSkillGaps()
    expect(national).toEqual(mockGaps)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/alignment\/gaps$/)

    const district = await fetchSkillGaps({ districtId: 7 })
    expect(district).toEqual(mockGaps)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/alignment\/gaps\?district=7$/)
  })
})
