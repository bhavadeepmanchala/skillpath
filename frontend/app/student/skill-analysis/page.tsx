"use client"

import React, {
  Suspense,
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
} from "react"
import Link from "next/link"
import { useSearchParams, useRouter } from "next/navigation"
import { motion } from "motion/react"
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  BookOpen,
  ChevronRight,
} from "lucide-react"
import {
  PageHeader,
  FindingHeadline,
  SectionHeader,
  SourceCaption,
  SectionRule,
  Drawer,
  Skeleton,
  ErrorState,
  EmptyState,
  DeltaBadge,
  LowSampleBadge,
  ReadinessRing,
  LearningPathTimeline,
  usePrefersReducedMotion,
} from "@/components/ui-kit"
import {
  fetchRoles,
  fetchSkills,
  fetchCourses,
  fetchBulkCourseAlignments,
  fetchTopSkills,
  fetchDemandTrends,
  isLowSample,
  LOW_SAMPLE_THRESHOLD,
  RoleItem,
  SkillItem,
  CourseItem,
  CourseAlignmentResponse,
  DemandTrendsResponse,
  SkillDemandItem,
  SkillTrendItem,
} from "@/lib/demand-api"
import {
  readStudentProfile,
  resolveProfileFromUrlAndStorage,
  computeReadinessMetrics,
  groupLearningPath,
  rankClosestRoles,
  buildStudentReadinessSentence,
  buildClosestRoleHeadline,
  type ClosestRoleCandidate,
} from "@/lib/student"

function SkillAnalysisContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const reducedMotion = usePrefersReducedMotion()

  const roleParam = searchParams.get("role")
  const skillsParam = searchParams.get("skills")

  // Catalog base state
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [allSkills, setAllSkills] = useState<SkillItem[]>([])
  const [courses, setCourses] = useState<CourseItem[]>([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [savedProfile, setSavedProfile] = useState<ReturnType<typeof readStudentProfile>>(null)

  // Current Role Data
  const [topSkills, setTopSkills] = useState<SkillDemandItem[]>([])
  const [trends, setTrends] = useState<DemandTrendsResponse | null>(null)
  const [roleDataLoading, setRoleDataLoading] = useState(true)
  const [roleDataError, setRoleDataError] = useState<string | null>(null)

  // Course Alignments (never blocks hero)
  const [alignments, setAlignments] = useState<CourseAlignmentResponse[]>([])
  const [alignmentsLoading, setAlignmentsLoading] = useState(true)
  const [alignmentsError, setAlignmentsError] = useState<string | null>(null)
  const [alignmentCache, setAlignmentCache] = useState<
    Record<string, CourseAlignmentResponse[]>
  >({})

  // Closest Roles Comparison
  const [roleFits, setRoleFits] = useState<ClosestRoleCandidate[]>([])
  const [roleFitsLoading, setRoleFitsLoading] = useState(true)
  const [roleFitsError, setRoleFitsError] = useState<string | null>(null)
  const [roleFitCache, setRoleFitCache] = useState<Record<string, ClosestRoleCandidate[]>>({})

  // Course Drawer state
  const [selectedAlignment, setSelectedAlignment] =
    useState<CourseAlignmentResponse | null>(null)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)

  // Resolve URL vs saved localStorage profile (URL always takes priority)
  const { roleId: resolvedRoleId, rawSkillTokens, source: profileSource } = useMemo(
    () =>
      resolveProfileFromUrlAndStorage({
        urlRole: roleParam,
        urlSkills: skillsParam,
        savedProfile,
      }),
    [roleParam, skillsParam, savedProfile]
  )

  const activeRoleRef = useRef<string | null>(resolvedRoleId)
  useEffect(() => {
    activeRoleRef.current = resolvedRoleId
  }, [resolvedRoleId])

  useEffect(() => {
    setSavedProfile(readStudentProfile())
  }, [])

  // 1. Load Initial Catalog Data
  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      const [fetchedRoles, fetchedSkills, fetchedCourses] = await Promise.all([
        fetchRoles(),
        fetchSkills(),
        fetchCourses(),
      ])
      setRoles(fetchedRoles)
      setAllSkills(fetchedSkills)
      setCourses(fetchedCourses)
    } catch {
      setCatalogError("Could not load role and course catalogues from the server.")
    } finally {
      setCatalogLoading(false)
    }
  }, [])

  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  // Parse and validate selected skills
  const { selectedSkillIds, unknownSkillIds } = useMemo(() => {
    if (rawSkillTokens.length === 0) return { selectedSkillIds: [], unknownSkillIds: [] }
    const validIds: number[] = []
    const invalidIds: string[] = []

    const validIdSet = new Set(allSkills.map((s) => s.id))
    for (const token of rawSkillTokens) {
      const n = Number(token)
      if (!isNaN(n) && validIdSet.has(n)) {
        validIds.push(n)
      } else {
        invalidIds.push(token)
      }
    }
    return { selectedSkillIds: validIds, unknownSkillIds: invalidIds }
  }, [rawSkillTokens, allSkills])

  const currentRole = useMemo(() => {
    if (!resolvedRoleId || roles.length === 0) return null
    return roles.find((r) => String(r.id) === resolvedRoleId) || null
  }, [resolvedRoleId, roles])

  // 2. Load top skills & trends for target role
  const loadRoleDemandData = useCallback(async () => {
    if (!resolvedRoleId) return
    const roleIdNum = Number(resolvedRoleId)
    if (isNaN(roleIdNum)) return

    setRoleDataLoading(true)
    setRoleDataError(null)

    try {
      const [skillsRes, trendsRes] = await Promise.all([
        fetchTopSkills({ roleId: roleIdNum, limit: 15 }),
        fetchDemandTrends({ roleId: roleIdNum }),
      ])
      if (activeRoleRef.current === resolvedRoleId) {
        setTopSkills(skillsRes.skills || [])
        setTrends(trendsRes)
      }
    } catch {
      if (activeRoleRef.current === resolvedRoleId) {
        setRoleDataError("Could not load demand and trend data for this role.")
      }
    } finally {
      if (activeRoleRef.current === resolvedRoleId) {
        setRoleDataLoading(false)
      }
    }
  }, [resolvedRoleId])

  useEffect(() => {
    if (currentRole) {
      loadRoleDemandData()
    }
  }, [currentRole, loadRoleDemandData])

  // 3. Load course alignments for target role (non-blocking)
  const loadAlignments = useCallback(async () => {
    if (!resolvedRoleId) return
    const roleIdNum = Number(resolvedRoleId)
    if (isNaN(roleIdNum)) return

    if (alignmentCache[resolvedRoleId]) {
      setAlignments(alignmentCache[resolvedRoleId])
      setAlignmentsLoading(false)
      setAlignmentsError(null)
      return
    }

    setAlignmentsLoading(true)
    setAlignmentsError(null)

    const controller = new AbortController()
    try {
      const results = await fetchBulkCourseAlignments(
        { roleId: roleIdNum },
        controller.signal
      )
      if (activeRoleRef.current === resolvedRoleId) {
        setAlignmentCache((prev) => ({ ...prev, [resolvedRoleId]: results }))
        setAlignments(results)
      }
    } catch {
      if (activeRoleRef.current === resolvedRoleId) {
        setAlignmentsError("Could not calculate course alignments for this role.")
      }
    } finally {
      if (activeRoleRef.current === resolvedRoleId) {
        setAlignmentsLoading(false)
      }
    }
  }, [resolvedRoleId, alignmentCache])

  useEffect(() => {
    if (currentRole) {
      loadAlignments()
    }
  }, [currentRole, loadAlignments])

  // 4. Load closest role fits across every role
  const loadRoleFits = useCallback(async () => {
    if (roles.length === 0) return

    const cacheKey = selectedSkillIds.slice().sort((a, b) => a - b).join(",")
    if (roleFitCache[cacheKey]) {
      setRoleFits(roleFitCache[cacheKey])
      setRoleFitsLoading(false)
      setRoleFitsError(null)
      return
    }

    setRoleFitsLoading(true)
    setRoleFitsError(null)

    try {
      // Parallel top-skills calls across all roles; a bulk endpoint would be better later.
      const results: ClosestRoleCandidate[] = await Promise.all(
        roles.map(async (r) => {
          try {
            const res = await fetchTopSkills({ roleId: r.id, limit: 15 })
            const t15 = (res.skills || []).slice(0, 15)
            const metrics = computeReadinessMetrics(t15, selectedSkillIds)
            return {
              roleId: r.id,
              name: r.name,
              sector: r.sector,
              readinessPct: metrics.readinessPct,
              coveredCount: metrics.coveredCount,
              totalCount: metrics.totalCount,
              status: "ok" as const,
            }
          } catch {
            return {
              roleId: r.id,
              name: r.name,
              sector: r.sector,
              readinessPct: 0,
              coveredCount: 0,
              totalCount: 0,
              status: "error" as const,
            }
          }
        })
      )

      const ranked = rankClosestRoles(results)
      setRoleFitCache((prev) => ({ ...prev, [cacheKey]: ranked }))
      setRoleFits(ranked)
    } catch {
      setRoleFitsError("Could not compute fits across all roles.")
    } finally {
      setRoleFitsLoading(false)
    }
  }, [roles, selectedSkillIds, roleFitCache])

  useEffect(() => {
    if (roles.length > 0 && !catalogLoading) {
      loadRoleFits()
    }
  }, [roles, catalogLoading, loadRoleFits])

  const trendMap = useMemo(() => {
    const map = new Map<number, SkillTrendItem>()
    if (!trends) return map
    const all = [...(trends.rising || []), ...(trends.declining || [])]
    for (const item of all) {
      if (item.skillId != null) {
        map.set(item.skillId, item)
      }
    }
    return map
  }, [trends])

  const top15 = useMemo(() => topSkills.slice(0, 15), [topSkills])

  const {
    readinessPct,
    coveredSkills: coveredTop15,
    missingSkills: missingTop15,
    coveredCount,
    totalCount,
    tickedShare: coveredTop15Share,
    totalShare: totalTop15Share,
  } = useMemo(
    () => computeReadinessMetrics(top15, selectedSkillIds),
    [top15, selectedSkillIds]
  )

  const otherSelectedSkills = useMemo(() => {
    const top15Ids = new Set(top15.map((s) => s.skillId))
    return selectedSkillIds
      .filter((id) => !top15Ids.has(id))
      .map(
        (id) =>
          allSkills.find((s) => s.id === id) || {
            id,
            name: `Skill #${id}`,
            category: "Other",
            aliases: [],
          }
      )
  }, [selectedSkillIds, top15, allSkills])

  const missingSkillIdsSet = useMemo(
    () => new Set(missingTop15.map((s) => s.skillId)),
    [missingTop15]
  )

  const learningPathStops = useMemo(
    () => groupLearningPath(missingTop15),
    [missingTop15]
  )

  const linkedAlignments = useMemo(() => {
    return alignments
      .filter((a) => a.roleLinkedToCourse === true)
      .sort((a, b) => (b.coverageScore ?? 0) - (a.coverageScore ?? 0))
  }, [alignments])

  const courseDetailsMap = useMemo(() => {
    const map = new Map<number, CourseItem>()
    for (const c of courses) {
      map.set(c.id, c)
    }
    return map
  }, [courses])

  const selectedCourseItem = useMemo(() => {
    if (!selectedAlignment) return null
    return courseDetailsMap.get(selectedAlignment.courseId) || null
  }, [selectedAlignment, courseDetailsMap])

  const readinessSentence = useMemo(
    () =>
      buildStudentReadinessSentence({
        readinessPct,
        roleName: currentRole?.name,
        coveredCount,
        totalCount,
      }),
    [readinessPct, currentRole?.name, coveredCount, totalCount]
  )

  const closestRoleHeadline = useMemo(
    () => buildClosestRoleHeadline(roleFits),
    [roleFits]
  )

  // Loading state
  if (catalogLoading) {
    return (
      <div className="space-y-6 pb-12">
        <PageHeader
          title="Skill Analysis"
          standfirst="Your skills compared with synthetic job-posting demand for the role you chose."
          showSyntheticBadge={false}
        />
        <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    )
  }

  // Error state
  if (catalogError) {
    return (
      <div className="space-y-6 pb-12">
        <PageHeader
          title="Skill Analysis"
          standfirst="Your skills compared with synthetic job-posting demand for the role you chose."
          showSyntheticBadge={false}
        />
        <ErrorState message={catalogError} onRetry={loadCatalog} />
      </div>
    )
  }

  const isRoleInvalid = !resolvedRoleId || !currentRole
  const hasUnknownSkills = unknownSkillIds.length > 0

  if (isRoleInvalid || hasUnknownSkills) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto pb-12">
        <PageHeader
          title="Skill Analysis"
          standfirst="Your skills compared with synthetic job-posting demand for the role you chose."
          showSyntheticBadge={false}
        />
        <div className="rounded-2xl border border-border bg-card p-6 text-center space-y-4">
          <EmptyState
            title={
              isRoleInvalid
                ? "No valid role selected"
                : "Unknown skill identifiers in URL"
            }
            description={
              isRoleInvalid
                ? "Choose a target role and pick your skills on Skill Profile to see your readiness analysis."
                : `The URL contains unrecognized skill IDs (${unknownSkillIds.join(
                    ", "
                  )}). Please select skills from the catalog.`
            }
          />
          <div className="flex justify-center">
            <Link
              href="/student/describe-myself"
              className="min-h-[44px] inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground shadow-resting hover:opacity-95"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Go to Skill Profile</span>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-7 pb-12 animate-page-enter">
      {/* Page Header with Edit Profile Action */}
      <PageHeader
        title="Skill Analysis"
        standfirst="Your selected skills compared with synthetic job-posting demand, alternative roles, and training courses."
        showSyntheticBadge={false}
        meta={
          profileSource === "saved"
            ? "Loaded from your saved Skill Profile on this device"
            : undefined
        }
        actions={
          <Link
            href="/student/describe-myself"
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-medium text-foreground hover:border-primary/40 hover:bg-muted/50 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit Profile</span>
          </Link>
        }
      />

      {/* SECTION 1: Hero Readiness Ring + Subtle Blue Tint Focal Panel */}
      <section className="rounded-2xl border border-primary/20 bg-positive-subtle/50 p-5 sm:p-7 shadow-resting">
        {roleDataLoading ? (
          <div className="flex flex-col md:flex-row items-center gap-6">
            <Skeleton className="h-36 w-36 rounded-full shrink-0" />
            <div className="flex-1 space-y-3 w-full">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          </div>
        ) : roleDataError ? (
          <ErrorState message={roleDataError} onRetry={loadRoleDemandData} />
        ) : top15.length === 0 ? (
          <EmptyState
            title="No demand data"
            description="No top skills demand recorded for this role in the synthetic dataset."
          />
        ) : (
          <div className="flex flex-col md:flex-row items-center md:items-start gap-6 sm:gap-8">
            <ReadinessRing
              percentage={readinessPct}
              label={`Readiness for ${currentRole.name}`}
              caption={`${coveredCount} of ${totalCount} skills`}
            />

            <div className="flex-1 space-y-4 w-full">
              <FindingHeadline
                kicker={`Readiness for ${currentRole.name}`}
                sentence={readinessSentence}
              >
                <SourceCaption
                  scope={currentRole.name}
                  window={
                    trends?.latestWindow
                      ? `${trends.latestWindow.from} – ${trends.latestWindow.to}`
                      : "Latest 3-month window"
                  }
                  note="Weighted by employer demand share"
                />
              </FindingHeadline>

              <div className="rounded-xl bg-muted/60 px-4 py-3 text-xs text-muted-foreground space-y-1">
                <div className="font-mono text-[11px] text-foreground break-words">
                  Formula: (Covered Top-{totalCount} Share: {(coveredTop15Share * 100).toFixed(1)}% / Total Top-
                  {totalCount} Share: {(totalTop15Share * 100).toFixed(1)}%) &times; 100 ={" "}
                  {readinessPct.toFixed(1)}%
                </div>
                <p className="text-[11px]">
                  Based on top {totalCount} skills demanded in job postings for {currentRole.name}. 0% is accurate when none of those top skills are selected.
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2: Skills You Have vs Missing Skills (Pill groups) */}
      <section className="space-y-4">
        <SectionHeader
          title="Skills breakdown"
          subtitle={`Your covered and missing skills among the top ${totalCount} demanded for ${currentRole.name}.`}
        />

        {roleDataLoading ? (
          <div className="grid gap-6 md:grid-cols-2">
            <Skeleton className="h-44 w-full rounded-2xl" />
            <Skeleton className="h-44 w-full rounded-2xl" />
          </div>
        ) : roleDataError ? (
          <ErrorState message={roleDataError} onRetry={loadRoleDemandData} />
        ) : top15.length === 0 ? (
          <EmptyState
            title="No skills breakdown"
            description="No skills data available for this role."
          />
        ) : (
          <div className="space-y-5">
            <div className="grid gap-6 md:grid-cols-2">
              {/* Skills you have */}
              <div className="rounded-2xl border border-primary/20 bg-positive-subtle/60 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-positive-foreground">
                  Skills you have ({coveredTop15.length})
                </h3>
                {coveredTop15.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">
                    You have not selected any of the top {totalCount} skills for this role.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {coveredTop15.map((s) => (
                      <span
                        key={s.skillId}
                        className="inline-flex items-center gap-2 rounded-full border-2 border-primary bg-positive-subtle px-3.5 py-2 text-xs font-medium text-positive-foreground shadow-resting"
                      >
                        <Check className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span className="font-semibold text-foreground">{s.name}</span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {(s.share * 100).toFixed(1)}%
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Missing skills */}
              <div className="rounded-2xl border border-border bg-card/85 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Missing skills ({missingTop15.length})
                </h3>
                {missingTop15.length === 0 ? (
                  <p className="text-xs font-medium text-positive-foreground py-3 border-y border-border/70">
                    You have covered all top {totalCount} skills for this role.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {missingTop15.map((s) => {
                      const trendItem = trendMap.get(s.skillId)
                      const lowSample = isLowSample(
                        trendItem?.postingsLatest,
                        trends?.minPostings || LOW_SAMPLE_THRESHOLD
                      )
                      return (
                        <span
                          key={s.skillId}
                          className="inline-flex flex-wrap items-center gap-2 rounded-full border border-border bg-card px-3.5 py-2 text-xs text-foreground"
                        >
                          <span className="font-medium">{s.name}</span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {(s.share * 100).toFixed(1)}%
                          </span>
                          {trendItem && (
                            <DeltaBadge
                              value={trendItem.change}
                              size="sm"
                              showLabel={false}
                            />
                          )}
                          {lowSample && <LowSampleBadge />}
                        </span>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Other skills listed by student outside top 15 */}
            {otherSelectedSkills.length > 0 && (
              <div className="rounded-2xl border border-border/80 bg-muted/30 p-4 space-y-2">
                <h3 className="text-xs font-semibold text-foreground">
                  Other skills you listed outside this role&apos;s top {totalCount}
                </h3>
                <p className="text-xs text-muted-foreground">
                  These skills are not among the top {totalCount} most demanded in job postings for{" "}
                  {currentRole.name}. They stay preserved here:
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {otherSelectedSkills.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center rounded-full bg-card px-3 py-1 text-xs text-muted-foreground border border-border"
                    >
                      {s.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <SectionRule />

      {/* SECTION 3: Learning Path */}
      <section className="space-y-4">
        <SectionHeader
          title="What to learn next"
          subtitle="Missing top skills grouped into three stops by employer demand share descending (ties broken by skill ID)."
        />

        {roleDataLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full rounded-xl" />
            ))}
          </div>
        ) : roleDataError ? (
          <ErrorState message={roleDataError} onRetry={loadRoleDemandData} />
        ) : learningPathStops.length === 0 ? (
          <EmptyState
            title="No skill gaps"
            description={`You have already acquired all top ${totalCount} skills demanded for this role.`}
            icon={CheckCircle2}
          />
        ) : (
          <LearningPathTimeline
            stops={learningPathStops}
            trendLookup={(skill) => trendMap.get(skill.skillId)}
            isLowSampleCheck={(postings) =>
              isLowSample(postings, trends?.minPostings || LOW_SAMPLE_THRESHOLD)
            }
          />
        )}
      </section>

      <SectionRule />

      {/* SECTION 4: Closest Roles (Open ranked rows + layout-animated scaleX bars, no table) */}
      <section className="space-y-4">
        <SectionHeader
          title="Closest roles"
          subtitle="Every tracked role ranked by how well your selected skills fit its top 15 requirements. Select any role to switch your analysis."
        />

        {roleFitsLoading ? (
          <div className="space-y-2.5" aria-live="polite">
            <p className="text-xs font-medium text-muted-foreground">
              Comparing your skills across all {roles.length} roles...
            </p>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : roleFitsError ? (
          <ErrorState message={roleFitsError} onRetry={loadRoleFits} />
        ) : roleFits.length === 0 ? (
          <EmptyState
            title="No role fits"
            description="Unable to compute role comparisons."
          />
        ) : (
          <div className="space-y-4">
            <FindingHeadline kicker="Best Overall Role Fit" sentence={closestRoleHeadline}>
              <SourceCaption
                scope={`${roleFits.length} tracked roles`}
                note="Common transferable skills appear across many roles, so readiness scores can overlap"
              />
            </FindingHeadline>

            <div className="divide-y divide-border/70 border-y border-border/70">
              {roleFits.map((r, idx) => {
                const isSelected = String(r.roleId) === resolvedRoleId
                const barFraction = Math.min(1, Math.max(0, r.readinessPct / 100))

                return (
                  <motion.button
                    key={r.roleId}
                    type="button"
                    layout={!reducedMotion}
                    transition={{ duration: reducedMotion ? 0 : 0.25, ease: "easeOut" }}
                    onClick={() => {
                      const nextSkills = selectedSkillIds.join(",")
                      router.push(
                        `/student/skill-analysis?role=${r.roleId}&skills=${encodeURIComponent(
                          nextSkills
                        )}`
                      )
                    }}
                    aria-current={isSelected ? "true" : undefined}
                    className={`w-full min-h-[54px] text-left py-3 px-3 -mx-3 rounded-xl transition-colors duration-120 flex flex-col sm:flex-row sm:items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? "bg-primary/[0.08] border-l-2 border-l-primary pl-3.5"
                        : "hover:bg-primary/[0.04]"
                    }`}
                  >
                    <div className="flex items-baseline gap-2.5 min-w-0 sm:w-5/12">
                      <span className="w-5 shrink-0 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground break-words">
                            {r.name}
                          </span>
                          {isSelected && (
                            <span className="rounded-full bg-positive-subtle border border-primary/30 px-2 py-0.5 text-[10px] font-semibold uppercase text-positive-foreground">
                              Selected
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">{r.sector}</span>
                      </div>
                    </div>

                    {/* Readiness Bar */}
                    <div className="flex-1 flex items-center gap-3 min-w-0">
                      <div
                        className="flex-1 h-2.5 rounded-full bg-muted overflow-hidden"
                        aria-hidden="true"
                      >
                        <motion.div
                          style={{ transformOrigin: "left center" }}
                          initial={reducedMotion ? { scaleX: barFraction } : { scaleX: 0 }}
                          animate={{ scaleX: barFraction }}
                          transition={{
                            duration: reducedMotion ? 0 : 0.4,
                            ease: "easeOut",
                          }}
                          className={`h-full w-full rounded-full ${
                            isSelected ? "bg-primary" : "bg-primary/65"
                          }`}
                        />
                      </div>

                      <div className="flex items-baseline gap-2.5 shrink-0 text-right">
                        {r.status === "ok" ? (
                          <>
                            <span className="text-xs font-mono text-muted-foreground tabular-nums">
                              {r.coveredCount}/{r.totalCount}
                            </span>
                            <span className="font-serif text-sm font-bold tabular-nums text-foreground w-14">
                              {r.readinessPct.toFixed(1)}%
                            </span>
                          </>
                        ) : (
                          <span className="text-xs text-negative-foreground">unavailable</span>
                        )}
                      </div>
                    </div>
                  </motion.button>
                )
              })}
            </div>

            <p className="text-xs text-muted-foreground">
              Share of each role&apos;s demand that your skills cover. Common soft skills appear in many roles, so scores overlap.
            </p>
          </div>
        )}
      </section>

      <SectionRule />

      {/* SECTION 5: Courses Covering This Role */}
      <section className="space-y-4">
        <SectionHeader
          title="Courses that cover this role"
          subtitle={`Training courses linked to ${currentRole.name}, ranked by overall role coverage score.`}
        />

        {alignmentsLoading ? (
          <div className="space-y-3" aria-live="polite">
            <p className="text-xs font-medium text-muted-foreground">
              Checking courses...
            </p>
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-xl" />
            ))}
          </div>
        ) : alignmentsError ? (
          <ErrorState message={alignmentsError} onRetry={loadAlignments} />
        ) : linkedAlignments.length === 0 ? (
          <EmptyState
            title="No linked courses"
            description={`No courses in the synthetic catalogue are linked to ${currentRole.name}.`}
          />
        ) : (
          <div className="space-y-3">
            <div className="divide-y divide-border/70 border-y border-border/70">
              {linkedAlignments.map((a, idx) => {
                const courseInfo = courseDetailsMap.get(a.courseId)
                const missingTaughtCount = a.coveredSkills.filter((cs) =>
                  missingSkillIdsSet.has(cs.skillId)
                ).length
                const coverage = Math.min(100, Math.max(0, a.coverageScore ?? 0))

                return (
                  <motion.button
                    key={a.courseId}
                    type="button"
                    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0 : 0.2,
                      delay: reducedMotion || idx >= 8 ? 0 : idx * 0.03,
                    }}
                    onClick={() => {
                      setSelectedAlignment(a)
                      setIsDrawerOpen(true)
                    }}
                    className="w-full min-h-[56px] text-left py-3.5 px-3 -mx-3 rounded-xl hover:bg-primary/[0.05] transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <BookOpen className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                        <span className="text-sm font-semibold text-foreground">
                          {a.courseName}
                        </span>
                        {courseInfo && (
                          <span className="text-[11px] text-muted-foreground">
                            {courseInfo.sector} &middot; {courseInfo.durationWeeks} weeks
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-medium text-positive-foreground">
                        Teaches {missingTaughtCount} of your missing skills
                      </div>
                    </div>

                    <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                      <div className="flex flex-col items-end gap-1">
                        <span className="font-serif text-sm font-bold text-foreground tabular-nums">
                          {coverage.toFixed(1)}% coverage
                        </span>
                        <div
                          className="w-24 h-2 rounded-full bg-muted overflow-hidden"
                          aria-hidden="true"
                        >
                          <motion.div
                            style={{ transformOrigin: "left center" }}
                            initial={
                              reducedMotion ? { scaleX: coverage / 100 } : { scaleX: 0 }
                            }
                            animate={{ scaleX: coverage / 100 }}
                            transition={{
                              duration: reducedMotion ? 0 : 0.4,
                              ease: "easeOut",
                            }}
                            className="h-full w-full bg-primary rounded-full"
                          />
                        </div>
                      </div>
                      <ChevronRight
                        className="h-4 w-4 text-muted-foreground shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                  </motion.button>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Coverage checks taught level against typical employer required level; missing levels count as met. Courses come from the synthetic catalogue.
            </p>
          </div>
        )}
      </section>

      {/* Course Detail Drawer */}
      <Drawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title={selectedAlignment?.courseName || "Course Alignment"}
        subtitle={
          selectedCourseItem
            ? `${selectedCourseItem.sector} · ${selectedCourseItem.durationWeeks} weeks`
            : undefined
        }
      >
        {selectedAlignment && (
          <div className="space-y-6 text-sm">
            <div className="rounded-xl border border-primary/20 bg-positive-subtle/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Target Role</span>
                <span className="font-medium text-foreground">
                  {selectedAlignment.roleName}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Role Coverage Score</span>
                <span className="font-serif text-base font-bold text-primary">
                  {(selectedAlignment.coverageScore ?? 0).toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Postings Analyzed</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {selectedAlignment.postingsInScope.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            {/* Covered Skills */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Covered Skills</span>
                <span className="font-mono text-[11px] font-normal">
                  {selectedAlignment.coveredSkills.length} skills
                </span>
              </h3>

              {selectedAlignment.coveredSkills.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  None of the top skills for this role are taught in this course.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-xl border border-border bg-card">
                  {selectedAlignment.coveredSkills.map((s) => {
                    const isMissingForStudent = missingSkillIdsSet.has(s.skillId)
                    return (
                      <div
                        key={s.skillId}
                        className="p-2.5 flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <Check className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                          <span className="font-medium text-foreground">{s.name}</span>
                          {isMissingForStudent && (
                            <span className="px-2 py-0.5 rounded-full bg-positive-subtle text-positive-foreground text-[10px] font-medium">
                              closes your gap
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {(s.demandShare * 100).toFixed(1)}%
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Missing Skills */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Missing Skills</span>
                <span className="font-mono text-[11px] font-normal">
                  {selectedAlignment.missingSkills.length} skills
                </span>
              </h3>

              {selectedAlignment.missingSkills.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  This course covers all top skills for the role.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-xl border border-border bg-card">
                  {selectedAlignment.missingSkills.map((s) => (
                    <div
                      key={s.skillId}
                      className="p-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <span>
                        {s.name}
                        {s.levelTooLow && (
                          <span className="ml-1.5 inline-block rounded bg-attention-subtle px-1.5 py-0.5 text-[10px] font-medium text-attention-foreground">
                            {s.taughtLevel && s.requiredLevel
                              ? `Taught ${s.taughtLevel} · needs ${s.requiredLevel}`
                              : "Taught level too low"}
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {(s.demandShare * 100).toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground pt-2">
              Coverage checks taught level against typical employer required level; missing levels count as met.
            </p>
          </div>
        )}
      </Drawer>
    </div>
  )
}

function SkillAnalysisSkeleton() {
  return (
    <div className="space-y-6 pb-12">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-96" />
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  )
}

export default function SkillAnalysisPage() {
  return (
    <Suspense fallback={<SkillAnalysisSkeleton />}>
      <SkillAnalysisContent />
    </Suspense>
  )
}
