"use client"

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { motion, AnimatePresence } from "motion/react"
import {
  CheckCircle2,
  RotateCcw,
  ChevronRight,
  Check,
  Sparkles,
} from "lucide-react"

import {
  PageHeader,
  FindingHeadline,
  SectionHeader,
  SourceCaption,
  SectionRule,
  LowSampleBadge,
  DeltaBadge,
  SelectField,
  Drawer,
  ErrorState,
  EmptyState,
  Skeleton,
  TableSkeleton,
  ReadinessRing,
  MilestoneBanner,
  LearningPathTimeline,
  HonestyNote,
  usePrefersReducedMotion,
} from "@/components/ui-kit"

import {
  fetchRoles,
  fetchCourses,
  fetchBulkCourseAlignments,
  fetchTopSkills,
  fetchDemandTrends,
  isLowSample,
  LOW_SAMPLE_THRESHOLD,
  RoleItem,
  CourseItem,
  CourseAlignmentResponse,
  DemandTrendsResponse,
  SkillTrendItem,
  SkillDemandItem,
} from "@/lib/demand-api"

import {
  STUDENT_TARGET_ROLE_STORAGE_KEY,
  TOUCH_PREVIEW_HOLD_MS,
  getStudentRoleTicksStorageKey,
  computeReadinessMetrics,
  computeWhatIfGainPts,
  groupLearningPath,
  updateMilestonesOnUserChange,
  createHoverIntentController,
  buildStudentReadinessSentence,
  type HoverIntentController,
} from "@/lib/student"

export default function CareerNavigatorPage() {
  const reducedMotion = usePrefersReducedMotion()

  // ---------------------------------------------------------------------------
  // 1. Roles & Target Role State
  // ---------------------------------------------------------------------------
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [rolesLoading, setRolesLoading] = useState(true)
  const [rolesError, setRolesError] = useState<string | null>(null)
  const [selectedRoleId, setSelectedRoleId] = useState<string>("")
  const [isClientHydrated, setIsClientHydrated] = useState(false)

  // ---------------------------------------------------------------------------
  // 2. Skills & Trends State for Selected Role
  // ---------------------------------------------------------------------------
  const [skills, setSkills] = useState<SkillDemandItem[]>([])
  const [trends, setTrends] = useState<DemandTrendsResponse | null>(null)
  const [skillsLoading, setSkillsLoading] = useState(true)
  const [skillsError, setSkillsError] = useState<string | null>(null)

  // Ticked skill IDs + What-If hover/touch preview + Milestone toast state
  const [tickedSkillIds, setTickedSkillIds] = useState<number[]>([])
  const [previewSkillId, setPreviewSkillId] = useState<number | null>(null)
  const [activeMilestone, setActiveMilestone] = useState<number | null>(null)
  const celebratedMilestonesRef = useRef<Set<number>>(new Set())

  // Hover-intent controller (60 ms enter, 150 ms group leave) & touch long-press refs
  const hoverCtrlRef = useRef<HoverIntentController | null>(null)
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressConsumedSkillRef = useRef<number | null>(null)

  useEffect(() => {
    const ctrl = createHoverIntentController((id) => setPreviewSkillId(id))
    hoverCtrlRef.current = ctrl
    return () => {
      ctrl.dispose()
      hoverCtrlRef.current = null
      if (touchTimerRef.current !== null) {
        clearTimeout(touchTimerRef.current)
        touchTimerRef.current = null
      }
    }
  }, [])

  // ---------------------------------------------------------------------------
  // 3. Courses & Alignments State
  // ---------------------------------------------------------------------------
  const [courses, setCourses] = useState<CourseItem[]>([])
  const [coursesLoading, setCoursesLoading] = useState(true)
  const [coursesError, setCoursesError] = useState<string | null>(null)

  const [alignments, setAlignments] = useState<CourseAlignmentResponse[]>([])
  const [alignmentsLoading, setAlignmentsLoading] = useState(false)
  const [alignmentsError, setAlignmentsError] = useState<string | null>(null)

  const [alignmentCache, setAlignmentCache] = useState<
    Record<string, CourseAlignmentResponse[]>
  >({})
  const activeAlignmentRoleRef = useRef<string | null>(null)

  // Course Drawer state
  const [selectedAlignment, setSelectedAlignment] =
    useState<CourseAlignmentResponse | null>(null)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)

  // ---------------------------------------------------------------------------
  // 4. Client Hydration, Palette Event Sync, & Initial Data Loading
  // ---------------------------------------------------------------------------
  useEffect(() => {
    setIsClientHydrated(true)
  }, [])

  useEffect(() => {
    const handleRoleEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ roleId?: string }>).detail
      if (detail?.roleId) {
        setSelectedRoleId(detail.roleId)
        setActiveMilestone(null)
        celebratedMilestonesRef.current = new Set()
        hoverCtrlRef.current?.clearNow()
      }
    }
    window.addEventListener("skillpath:student-role-updated", handleRoleEvent)
    return () =>
      window.removeEventListener("skillpath:student-role-updated", handleRoleEvent)
  }, [])

  const loadRolesAndCourses = useCallback(async () => {
    setRolesLoading(true)
    setRolesError(null)
    setCoursesLoading(true)
    setCoursesError(null)

    try {
      const [fetchedRoles, fetchedCourses] = await Promise.all([
        fetchRoles(),
        fetchCourses(),
      ])

      const sortedRoles = [...fetchedRoles].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
      setRoles(sortedRoles)
      setCourses(fetchedCourses)

      let initialRoleId = ""
      try {
        const savedRole = localStorage.getItem(STUDENT_TARGET_ROLE_STORAGE_KEY)
        if (savedRole && sortedRoles.some((r) => String(r.id) === savedRole)) {
          initialRoleId = savedRole
        }
      } catch {
        // localStorage blocked or empty
      }

      if (!initialRoleId && sortedRoles.length > 0) {
        initialRoleId = String(sortedRoles[0].id)
      }

      setSelectedRoleId(initialRoleId)
    } catch {
      setRolesError("Could not load roles. Is the backend running?")
      setCoursesError("Could not load courses.")
    } finally {
      setRolesLoading(false)
      setCoursesLoading(false)
    }
  }, [])

  useEffect(() => {
    loadRolesAndCourses()
  }, [loadRolesAndCourses])

  // ---------------------------------------------------------------------------
  // 5. Handle Role Selection Change & Per-Role Storage Sync
  // ---------------------------------------------------------------------------
  const handleRoleChange = useCallback((newRoleId: string) => {
    setSelectedRoleId(newRoleId)
    setActiveMilestone(null)
    celebratedMilestonesRef.current = new Set()
    hoverCtrlRef.current?.clearNow()
    try {
      localStorage.setItem(STUDENT_TARGET_ROLE_STORAGE_KEY, newRoleId)
    } catch {
      // localStorage write error ignored
    }
  }, [])

  useEffect(() => {
    if (!isClientHydrated || !selectedRoleId) {
      setTickedSkillIds([])
      return
    }

    try {
      const raw = localStorage.getItem(getStudentRoleTicksStorageKey(selectedRoleId))
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          setTickedSkillIds(parsed.map(Number))
          return
        }
      }
    } catch {
      // localStorage read error ignored
    }
    setTickedSkillIds([])
  }, [selectedRoleId, isClientHydrated])

  const saveTicks = useCallback(
    (roleId: string, nextTicks: number[]) => {
      setTickedSkillIds(nextTicks)
      if (!isClientHydrated || !roleId) return
      try {
        localStorage.setItem(
          getStudentRoleTicksStorageKey(roleId),
          JSON.stringify(nextTicks)
        )
      } catch {
        // localStorage write error ignored
      }
    },
    [isClientHydrated]
  )

  const clearTicks = useCallback(() => {
    if (!selectedRoleId) return
    setActiveMilestone(null)
    celebratedMilestonesRef.current = new Set()
    hoverCtrlRef.current?.clearNow()
    saveTicks(selectedRoleId, [])
  }, [selectedRoleId, saveTicks])

  // ---------------------------------------------------------------------------
  // 6. Fetch Skills & Trends for Selected Role (Limit = 15)
  // ---------------------------------------------------------------------------
  const loadSkillsAndTrends = useCallback(async () => {
    if (!selectedRoleId) return
    setSkillsLoading(true)
    setSkillsError(null)

    const roleIdNum = Number(selectedRoleId)
    try {
      const [skillsRes, trendsRes] = await Promise.all([
        fetchTopSkills({ roleId: roleIdNum, limit: 15 }),
        fetchDemandTrends({ roleId: roleIdNum }),
      ])
      setSkills(skillsRes.skills || [])
      setTrends(trendsRes)
    } catch {
      setSkillsError("Could not load skills or trends for this role.")
    } finally {
      setSkillsLoading(false)
    }
  }, [selectedRoleId])

  useEffect(() => {
    loadSkillsAndTrends()
  }, [loadSkillsAndTrends])

  // ---------------------------------------------------------------------------
  // 7. Fetch Course Alignments for Selected Role (Bulk, non-blocking to Hero)
  // ---------------------------------------------------------------------------
  const loadAlignmentsForRole = useCallback(async () => {
    if (!selectedRoleId) return

    activeAlignmentRoleRef.current = selectedRoleId

    if (alignmentCache[selectedRoleId]) {
      setAlignments(alignmentCache[selectedRoleId])
      setAlignmentsLoading(false)
      setAlignmentsError(null)
      return
    }

    setAlignmentsLoading(true)
    setAlignmentsError(null)

    const roleIdNum = Number(selectedRoleId)
    const controller = new AbortController()
    try {
      const results = await fetchBulkCourseAlignments(
        { roleId: roleIdNum },
        controller.signal
      )

      if (activeAlignmentRoleRef.current !== selectedRoleId) {
        return
      }

      setAlignmentCache((prev) => ({ ...prev, [selectedRoleId]: results }))
      setAlignments(results)
    } catch {
      if (activeAlignmentRoleRef.current === selectedRoleId) {
        setAlignmentsError("Could not calculate course alignments.")
      }
    } finally {
      if (activeAlignmentRoleRef.current === selectedRoleId) {
        setAlignmentsLoading(false)
      }
    }
  }, [selectedRoleId, alignmentCache])

  useEffect(() => {
    loadAlignmentsForRole()
  }, [loadAlignmentsForRole])

  // ---------------------------------------------------------------------------
  // 8. Trends Mapping and Top 15 Readiness Calculations
  // ---------------------------------------------------------------------------
  const trendMap = useMemo(() => {
    const map = new Map<string, SkillTrendItem>()
    if (!trends) return map

    const allItems = [...(trends.rising || []), ...(trends.declining || [])]
    for (const item of allItems) {
      if (item.skillId != null) {
        map.set(`id:${item.skillId}`, item)
      }
      if (item.name) {
        map.set(`name:${item.name.toLowerCase().trim()}`, item)
      }
    }
    return map
  }, [trends])

  const getTrendForItem = useCallback(
    (item: SkillDemandItem): SkillTrendItem | undefined => {
      if (item.skillId != null && trendMap.has(`id:${item.skillId}`)) {
        return trendMap.get(`id:${item.skillId}`)
      }
      if (item.name && trendMap.has(`name:${item.name.toLowerCase().trim()}`)) {
        return trendMap.get(`name:${item.name.toLowerCase().trim()}`)
      }
      return undefined
    },
    [trendMap]
  )

  const top15Skills = useMemo(() => skills.slice(0, 15), [skills])

  const {
    readinessPct,
    coveredSkills: haveSkills,
    missingSkills: stillToLearnSkills,
    coveredCount: tickedCount,
    totalCount,
    tickedShare,
    totalShare,
  } = useMemo(
    () => computeReadinessMetrics(top15Skills, tickedSkillIds),
    [top15Skills, tickedSkillIds]
  )

  // Toggle tick + milestone update (both upward trigger AND downward dismiss + re-arm)
  const toggleSkillTick = useCallback(
    (skillId: number) => {
      if (!selectedRoleId) return
      const isCurrentlyTicked = tickedSkillIds.includes(skillId)
      const next = isCurrentlyTicked
        ? tickedSkillIds.filter((id) => id !== skillId)
        : [...tickedSkillIds, skillId]

      if (top15Skills.length > 0) {
        const nextMetrics = computeReadinessMetrics(top15Skills, next)
        const updated = updateMilestonesOnUserChange({
          prevPct: readinessPct,
          nextPct: nextMetrics.readinessPct,
          activeMilestone,
          celebrated: celebratedMilestonesRef.current,
        })
        celebratedMilestonesRef.current = updated.nextCelebrated
        setActiveMilestone(updated.activeMilestone)
      }

      if (previewSkillId === skillId) {
        hoverCtrlRef.current?.clearNow()
      }
      saveTicks(selectedRoleId, next)
    },
    [
      selectedRoleId,
      tickedSkillIds,
      top15Skills,
      readinessPct,
      activeMilestone,
      previewSkillId,
      saveTicks,
    ]
  )

  // Touch long-press helpers (450 ms hold previews what-if without toggling)
  const cancelTouchHold = useCallback(() => {
    if (touchTimerRef.current !== null) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }, [])

  const handleChipPointerDown = useCallback(
    (e: React.PointerEvent, skillId: number) => {
      if (e.pointerType !== "touch") return
      cancelTouchHold()
      longPressConsumedSkillRef.current = null
      touchTimerRef.current = setTimeout(() => {
        touchTimerRef.current = null
        longPressConsumedSkillRef.current = skillId
        hoverCtrlRef.current?.focusChip(skillId)
      }, TOUCH_PREVIEW_HOLD_MS)
    },
    [cancelTouchHold]
  )

  const handleChipClick = useCallback(
    (skillId: number) => {
      if (longPressConsumedSkillRef.current === skillId) {
        longPressConsumedSkillRef.current = null
        return
      }
      toggleSkillTick(skillId)
    },
    [toggleSkillTick]
  )

  const learningPathStops = useMemo(
    () => groupLearningPath(stillToLearnSkills),
    [stillToLearnSkills]
  )

  const untickedSkillIdsSet = useMemo(
    () => new Set(stillToLearnSkills.map((s) => s.skillId)),
    [stillToLearnSkills]
  )

  const tickedSkillIdsSet = useMemo(
    () => new Set(haveSkills.map((s) => s.skillId)),
    [haveSkills]
  )

  const linkedCourseAlignments = useMemo(() => {
    const filtered = alignments.filter((a) => a.roleLinkedToCourse === true)
    return [...filtered].sort(
      (a, b) => (b.coverageScore ?? 0) - (a.coverageScore ?? 0)
    )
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

  const currentRole = useMemo(() => {
    return roles.find((r) => String(r.id) === selectedRoleId)
  }, [roles, selectedRoleId])

  const roleSelectOptions = useMemo(() => {
    return roles.map((r) => ({
      label: r.name,
      value: String(r.id),
    }))
  }, [roles])

  const readinessSentence = useMemo(
    () =>
      buildStudentReadinessSentence({
        readinessPct,
        roleName: currentRole?.name,
        coveredCount: tickedCount,
        totalCount,
      }),
    [readinessPct, currentRole?.name, tickedCount, totalCount]
  )

  const previewSkill = useMemo(() => {
    if (previewSkillId == null) return null
    return stillToLearnSkills.find((s) => s.skillId === previewSkillId) || null
  }, [previewSkillId, stillToLearnSkills])

  const previewGainPts = useMemo(() => {
    if (!previewSkill) return 0
    return computeWhatIfGainPts(top15Skills, tickedSkillIds, previewSkill.skillId)
  }, [previewSkill, top15Skills, tickedSkillIds])

  return (
    <div className="space-y-6 pb-12 animate-page-enter">
      {/* Header: masthead & SourceCaption already carry Synthetic data once */}
      <PageHeader
        title="Career Navigator"
        standfirst="Pick your target role, tap the skills you already know, and see how close you are to employer demand."
        showSyntheticBadge={false}
      />

      {/* Tokenized Honesty Note */}
      <HonestyNote />

      {/* Section A: Hero (Subtle Blue Tint Focal Panel) */}
      <section className="rounded-2xl border border-primary/20 bg-positive-subtle/50 p-5 sm:p-7 shadow-resting space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-5 border-b border-primary/15">
          <div className="flex-1 max-w-md">
            {rolesLoading ? (
              <div className="flex items-center gap-2 w-full">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-11 flex-1 rounded-full" />
              </div>
            ) : rolesError ? (
              <div className="flex items-center gap-3">
                <span className="text-xs text-negative-foreground">{rolesError}</span>
                <button
                  type="button"
                  onClick={loadRolesAndCourses}
                  className="min-h-[44px] px-2 text-xs text-primary underline font-medium"
                >
                  Retry
                </button>
              </div>
            ) : (
              <SelectField
                id="target-role-select"
                label="Target role"
                value={selectedRoleId}
                onChange={handleRoleChange}
                options={roleSelectOptions}
                className="w-full"
              />
            )}
          </div>

          {currentRole && (
            <span className="inline-flex items-center self-start sm:self-center rounded-full bg-card border border-primary/20 px-3 py-1 text-xs font-medium text-muted-foreground">
              Sector: {currentRole.sector}
            </span>
          )}
        </div>

        {/* Hero Body with Role-Change Cross-Fade */}
        {skillsLoading ? (
          <div className="flex flex-col md:flex-row items-center gap-6 py-2">
            <Skeleton className="h-36 w-36 rounded-full shrink-0" />
            <div className="flex-1 space-y-3 w-full">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          </div>
        ) : skillsError ? (
          <ErrorState
            message="Failed to load skills for this role."
            onRetry={loadSkillsAndTrends}
          />
        ) : (
          <motion.div
            key={`hero-${selectedRoleId}`}
            initial={reducedMotion ? false : { opacity: 0.45 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reducedMotion ? 0 : 0.2 }}
            className="flex flex-col md:flex-row items-center md:items-start gap-6 sm:gap-8"
          >
            <ReadinessRing
              percentage={readinessPct}
              label={`Readiness for ${currentRole?.name || "selected role"}`}
              caption={`${tickedCount} of ${totalCount} skills`}
            />

            <div className="flex-1 space-y-4 w-full">
              <FindingHeadline
                kicker="Your Current Readiness"
                sentence={readinessSentence}
              >
                <SourceCaption
                  scope={currentRole?.name || "Target role"}
                  window={
                    trends?.latestWindow
                      ? `${trends.latestWindow.from} – ${trends.latestWindow.to}`
                      : "Latest 3-month window"
                  }
                  note="Weighted by employer demand share"
                />
              </FindingHeadline>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="rounded-xl bg-card/90 border border-primary/15 px-3.5 py-2.5 text-xs">
                  <span className="text-muted-foreground block text-[11px] uppercase tracking-wider font-semibold">
                    Skills Marked
                  </span>
                  <span className="font-serif text-lg font-bold text-foreground tabular-nums">
                    {tickedCount} of {totalCount} skills ticked
                  </span>
                </div>
                <div className="rounded-xl bg-card/90 border border-primary/15 px-3.5 py-2.5 text-xs">
                  <span className="text-muted-foreground block text-[11px] uppercase tracking-wider font-semibold">
                    Demand-Share Points
                  </span>
                  <span className="font-serif text-lg font-bold text-foreground tabular-nums">
                    {(tickedShare * 100).toFixed(1)} of {(totalShare * 100).toFixed(1)}
                  </span>
                </div>
              </div>

              <div className="space-y-1 text-xs text-muted-foreground">
                <p className="font-mono text-[11px]">
                  Readiness = (sum of demand share of ticked skills) / (sum of demand share of all{" "}
                  {totalCount} listed skills) &times; 100
                </p>
                <p className="text-[11px]">
                  One posting can list many skills, so shares across skills add up to more than 100%.
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </section>

      {/* One-time Self-Closing Fixed Toast for Milestones (25 / 50 / 75 / 100%) */}
      <MilestoneBanner
        threshold={activeMilestone}
        onDismiss={() => setActiveMilestone(null)}
      />

      {/* Section B: Tappable Skill Chips + Fixed-Height Blue What-If Slot */}
      <section className="space-y-4">
        <SectionHeader
          title={`Top ${totalCount} skills for ${currentRole?.name || "this role"}`}
          subtitle="Tap a skill chip to mark whether you know it. Chips glide smoothly between groups without layout jumps."
          actions={
            <button
              type="button"
              onClick={clearTicks}
              disabled={tickedSkillIds.length === 0}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear my ticks</span>
            </button>
          }
        />

        {/* Fixed-Height What-If Slot (always present, opacity cross-fade only -> ZERO layout shift) */}
        <div
          role="status"
          aria-live="polite"
          className="h-[68px] sm:h-[52px] flex items-center rounded-2xl border border-primary/25 bg-positive-subtle px-4 text-xs text-positive-foreground overflow-hidden"
        >
          <AnimatePresence mode="wait" initial={false}>
            {previewSkill ? (
              <motion.div
                key={`preview-${previewSkill.skillId}`}
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.12 }}
                className="flex items-center gap-2.5 leading-snug"
              >
                <Sparkles className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                <span>
                  <strong className="font-semibold">
                    +{previewGainPts.toFixed(1)} points
                  </strong>{" "}
                  of readiness if you learn{" "}
                  <strong className="font-semibold">{previewSkill.name}</strong>.
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="preview-idle"
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.12 }}
                className="flex items-center gap-2.5 leading-snug"
              >
                <Sparkles className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                <span>
                  Hover, focus or tap-hold a skill to see how much it would add.
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {skillsLoading ? (
          <TableSkeleton rows={6} cols={2} />
        ) : skillsError ? (
          <ErrorState
            message="Failed to load skills for this role."
            onRetry={loadSkillsAndTrends}
          />
        ) : top15Skills.length === 0 ? (
          <EmptyState
            title="No skills found"
            description="No employer demand postings found for this role."
          />
        ) : (
          <motion.div
            key={`chips-${selectedRoleId}`}
            initial={reducedMotion ? false : { opacity: 0.45 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reducedMotion ? 0 : 0.2 }}
            className="space-y-4"
          >
            {/* Group 1: Skills You Have (filled light blue tint chips + check icon) */}
            <div className="rounded-2xl border border-primary/20 bg-positive-subtle/50 p-4 sm:p-5 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-positive-foreground">
                Skills you have ({haveSkills.length})
              </h3>
              {haveSkills.length === 0 ? (
                <p className="text-xs text-muted-foreground py-1">
                  Tap any skill below to move it here and raise your readiness score.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {haveSkills.map((skill, idx) => {
                    const trend = getTrendForItem(skill)
                    const lowSample = trend
                      ? isLowSample(
                          trend.postingsLatest,
                          trends?.minPostings || LOW_SAMPLE_THRESHOLD
                        )
                      : false

                    return (
                      <motion.div
                        key={skill.skillId}
                        layout={!reducedMotion}
                        layoutId={reducedMotion ? undefined : `nav-chip-${skill.skillId}`}
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          layout: { type: "spring", stiffness: 360, damping: 30 },
                          opacity: {
                            duration: reducedMotion ? 0 : 0.18,
                            delay: reducedMotion || idx >= 12 ? 0 : idx * 0.03,
                          },
                          y: {
                            duration: reducedMotion ? 0 : 0.18,
                            delay: reducedMotion || idx >= 12 ? 0 : idx * 0.03,
                          },
                        }}
                      >
                        <button
                          type="button"
                          aria-pressed={true}
                          onClick={() => toggleSkillTick(skill.skillId)}
                          className="group min-h-[44px] inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="min-h-[44px] inline-flex items-center gap-2 rounded-full border-2 border-primary bg-positive-subtle px-4 py-2 text-left text-xs font-medium text-positive-foreground shadow-resting transition-[box-shadow,transform] duration-120 group-hover:shadow-raised group-active:scale-[0.96]">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shrink-0">
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 12 12"
                                fill="none"
                                aria-hidden="true"
                              >
                                <motion.path
                                  d="M2.5 6.5L5 9L9.5 3.5"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  initial={reducedMotion ? { pathLength: 1 } : { pathLength: 0 }}
                                  animate={{ pathLength: 1 }}
                                  transition={{ duration: reducedMotion ? 0 : 0.22 }}
                                />
                              </svg>
                            </span>
                            <span className="font-medium text-foreground">{skill.name}</span>
                            <span className="font-mono text-[11px] tabular-nums text-positive-foreground">
                              {(skill.share * 100).toFixed(1)}%
                            </span>
                            {trend && (
                              <DeltaBadge value={trend.change} size="sm" showLabel={false} />
                            )}
                            {lowSample && <LowSampleBadge />}
                          </span>
                        </button>
                      </motion.div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Group 2: Still to Learn (outlined on white + hover-intent group) */}
            <div
              className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-3"
              onPointerLeave={(e) => {
                if (e.pointerType !== "touch") {
                  hoverCtrlRef.current?.pointerLeaveGroup()
                }
                cancelTouchHold()
              }}
            >
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Still to learn ({stillToLearnSkills.length})
              </h3>
              {stillToLearnSkills.length === 0 ? (
                <p className="text-xs font-medium text-positive-foreground py-1">
                  Nice work — you have ticked every top skill listed for this role.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {stillToLearnSkills.map((skill, idx) => {
                    const trend = getTrendForItem(skill)
                    const lowSample = trend
                      ? isLowSample(
                          trend.postingsLatest,
                          trends?.minPostings || LOW_SAMPLE_THRESHOLD
                        )
                      : false
                    const whatIfPts = computeWhatIfGainPts(
                      top15Skills,
                      tickedSkillIds,
                      skill.skillId
                    )

                    return (
                      <motion.div
                        key={skill.skillId}
                        layout={!reducedMotion}
                        layoutId={reducedMotion ? undefined : `nav-chip-${skill.skillId}`}
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          layout: { type: "spring", stiffness: 360, damping: 30 },
                          opacity: {
                            duration: reducedMotion ? 0 : 0.18,
                            delay: reducedMotion || idx >= 12 ? 0 : idx * 0.03,
                          },
                          y: {
                            duration: reducedMotion ? 0 : 0.18,
                            delay: reducedMotion || idx >= 12 ? 0 : idx * 0.03,
                          },
                        }}
                      >
                        <button
                          type="button"
                          aria-pressed={false}
                          onPointerDown={(e) => handleChipPointerDown(e, skill.skillId)}
                          onPointerUp={cancelTouchHold}
                          onPointerCancel={cancelTouchHold}
                          onPointerEnter={(e) => {
                            if (e.pointerType !== "touch") {
                              hoverCtrlRef.current?.pointerEnterChip(skill.skillId)
                            }
                          }}
                          onFocus={() => hoverCtrlRef.current?.focusChip(skill.skillId)}
                          onBlur={() => hoverCtrlRef.current?.blurChip(skill.skillId)}
                          onClick={() => handleChipClick(skill.skillId)}
                          className="group min-h-[44px] inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="min-h-[44px] inline-flex flex-wrap items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-left text-xs font-medium text-foreground shadow-resting transition-[box-shadow,transform] duration-120 group-hover:shadow-raised group-hover:-translate-y-px group-active:scale-[0.96]">
                            <span
                              className="h-4 w-4 rounded-full border-2 border-muted-foreground/50 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{skill.name}</span>
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {(skill.share * 100).toFixed(1)}%
                            </span>
                            <span className="font-mono text-[11px] font-medium text-primary tabular-nums">
                              +{whatIfPts.toFixed(1)} pts
                            </span>
                            {trend && (
                              <DeltaBadge value={trend.change} size="sm" showLabel={false} />
                            )}
                            {lowSample && <LowSampleBadge />}
                          </span>
                        </button>
                      </motion.div>
                    )
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </section>

      <SectionRule />

      {/* Section C: Vertical Journey Learning Path */}
      <section className="space-y-4">
        <SectionHeader
          title="What to learn next"
          subtitle="Your missing skills arranged as a step-by-step path, ordered by highest employer demand share first (ties broken by skill ID)."
        />

        {skillsLoading ? (
          <TableSkeleton rows={5} cols={3} />
        ) : skillsError ? (
          <ErrorState
            message="Could not load learning roadmap."
            onRetry={loadSkillsAndTrends}
          />
        ) : learningPathStops.length === 0 ? (
          <EmptyState
            title={totalCount > 0 ? `All ${totalCount} skills ticked` : "All skills ticked"}
            description="You have marked all top employer skills for this role. Explore courses below to deepen or verify your skills."
            icon={CheckCircle2}
          />
        ) : (
          <div className="space-y-3">
            <LearningPathTimeline
              stops={learningPathStops}
              trendLookup={getTrendForItem}
              isLowSampleCheck={(postings) =>
                isLowSample(postings, trends?.minPostings || LOW_SAMPLE_THRESHOLD)
              }
              coveredSkillIds={tickedSkillIdsSet}
            />
            <p className="text-xs text-muted-foreground pt-2">
              Highest employer demand first; trend badges show whether demand share is rising or declining.
            </p>
          </div>
        )}
      </section>

      <SectionRule />

      {/* Section D: Courses That Cover This Role (First 8 stagger in once) */}
      <section className="space-y-4">
        <SectionHeader
          title="Courses that cover this role"
          subtitle="Training courses formally linked to this target role, ranked by overall role coverage score. Click any course to inspect its covered and missing skills."
        />

        {coursesLoading || alignmentsLoading ? (
          <div className="space-y-3" aria-live="polite">
            <p className="text-xs font-medium text-muted-foreground">
              Checking courses...
            </p>
            <TableSkeleton rows={4} cols={3} />
          </div>
        ) : coursesError || alignmentsError ? (
          <ErrorState
            message="Could not load courses or alignment data."
            onRetry={loadAlignmentsForRole}
          />
        ) : linkedCourseAlignments.length === 0 ? (
          <EmptyState
            title="No linked courses found"
            description="There are currently no courses in the catalog linked to this role."
          />
        ) : (
          <div className="space-y-3">
            <div className="divide-y divide-border/80 border-y border-border/80">
              {linkedCourseAlignments.map((alignment, idx) => {
                const courseItem = courseDetailsMap.get(alignment.courseId)
                const missingTaughtCount = alignment.coveredSkills.filter((cs) =>
                  untickedSkillIdsSet.has(cs.skillId)
                ).length
                const coverageScore = Math.min(100, Math.max(0, alignment.coverageScore ?? 0))

                return (
                  <motion.button
                    key={alignment.courseId}
                    type="button"
                    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0 : 0.2,
                      delay: reducedMotion || idx >= 8 ? 0 : idx * 0.03,
                    }}
                    onClick={() => {
                      setSelectedAlignment(alignment)
                      setIsDrawerOpen(true)
                    }}
                    className="w-full min-h-[56px] text-left py-3.5 px-3 -mx-3 rounded-xl hover:bg-primary/[0.05] cursor-pointer transition-colors duration-120 flex flex-col md:flex-row md:items-center md:justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground text-sm">
                          {alignment.courseName}
                        </span>
                        {courseItem?.sector && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                            {courseItem.sector}
                          </span>
                        )}
                        {courseItem?.durationWeeks != null && (
                          <span className="text-[11px] text-muted-foreground">
                            {courseItem.durationWeeks} weeks
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-positive-foreground font-medium">
                        Teaches {missingTaughtCount} of your missing skills
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0 justify-between md:justify-end">
                      <div className="text-right min-w-32">
                        <div className="flex items-center gap-2.5 justify-end">
                          <div
                            className="w-24 h-2 rounded-full bg-muted overflow-hidden"
                            aria-hidden="true"
                          >
                            <motion.div
                              style={{ transformOrigin: "left center" }}
                              initial={
                                reducedMotion
                                  ? { scaleX: coverageScore / 100 }
                                  : { scaleX: 0 }
                              }
                              animate={{ scaleX: coverageScore / 100 }}
                              transition={{
                                duration: reducedMotion ? 0 : 0.4,
                                ease: "easeOut",
                              }}
                              className="h-full w-full bg-primary rounded-full"
                            />
                          </div>
                          <span className="font-serif text-sm font-bold tabular-nums text-foreground">
                            {coverageScore.toFixed(1)}%
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                          Role coverage score
                        </span>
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

            <p className="text-xs text-muted-foreground pt-1">
              Coverage checks taught level against typical employer required level; missing levels count as met.
            </p>
          </div>
        )}
      </section>

      {/* Course Detail Drawer (carries student mood automatically) */}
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
                    const isMissingForStudent = untickedSkillIdsSet.has(s.skillId)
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
