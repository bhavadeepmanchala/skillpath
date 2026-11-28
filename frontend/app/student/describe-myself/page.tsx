"use client"

import React, { useEffect, useState, useMemo, useCallback, useTransition } from "react"
import { useRouter } from "next/navigation"
import { motion } from "motion/react"
import {
  ArrowRight,
  Loader2,
  Search,
  X,
  Check,
  CheckCircle2,
  Link2,
} from "lucide-react"
import {
  PageHeader,
  SectionHeader,
  SourceCaption,
  SelectField,
  Skeleton,
  ErrorState,
  EmptyState,
  usePrefersReducedMotion,
} from "@/components/ui-kit"
import {
  fetchRoles,
  fetchSkills,
  RoleItem,
  SkillItem,
} from "@/lib/demand-api"
import {
  readStudentProfile,
  writeStudentProfile,
} from "@/lib/student"

export default function DescribeMyselfPage() {
  const router = useRouter()
  const reducedMotion = usePrefersReducedMotion()
  const [isPending, startTransition] = useTransition()

  // Data states
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Form & hydration states
  const [selectedRoleId, setSelectedRoleId] = useState<string>("")
  const [selectedSkillIds, setSelectedSkillIds] = useState<number[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL")
  const [profileHydrated, setProfileHydrated] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [rolesData, skillsData] = await Promise.all([
        fetchRoles(),
        fetchSkills(),
      ])
      const sortedRoles = [...rolesData].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
      const sortedSkills = [...skillsData].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
      setRoles(sortedRoles)
      setSkills(sortedSkills)

      // Hydrate from saved localStorage profile once catalog is available
      const saved = readStudentProfile()
      if (saved) {
        const validRole = sortedRoles.some((r) => String(r.id) === saved.roleId)
          ? saved.roleId
          : ""
        const validSkillSet = new Set(sortedSkills.map((s) => s.id))
        const validSkills = saved.skillIds.filter((id) => validSkillSet.has(id))
        setSelectedRoleId(validRole)
        setSelectedSkillIds(validSkills)
      }
      setProfileHydrated(true)
    } catch {
      setError("Could not load roles and skills from backend. Is the server running?")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Sync if Ctrl K command palette adds a skill while on this page
  useEffect(() => {
    const handleProfileSync = () => {
      const saved = readStudentProfile()
      if (saved) {
        setSelectedSkillIds(saved.skillIds)
        if (saved.roleId) setSelectedRoleId(saved.roleId)
      }
    }
    window.addEventListener("skillpath:student-profile-updated", handleProfileSync)
    return () =>
      window.removeEventListener("skillpath:student-profile-updated", handleProfileSync)
  }, [])

  // Autosave to localStorage under "skillpath.student.profile.v1" after initial load
  useEffect(() => {
    if (!profileHydrated) return
    writeStudentProfile({
      roleId: selectedRoleId,
      skillIds: selectedSkillIds,
    })
  }, [profileHydrated, selectedRoleId, selectedSkillIds])

  // Clear copy toast after 3.5 seconds
  useEffect(() => {
    if (!copyFeedback) return
    const timer = setTimeout(() => setCopyFeedback(null), 3500)
    return () => clearTimeout(timer)
  }, [copyFeedback])

  // Group skills by category
  const skillsByCategory = useMemo(() => {
    const map = new Map<string, SkillItem[]>()
    for (const skill of skills) {
      const cat = skill.category || "General"
      if (!map.has(cat)) {
        map.set(cat, [])
      }
      map.get(cat)!.push(skill)
    }
    const sortedMap = new Map<string, SkillItem[]>()
    Array.from(map.keys())
      .sort((a, b) => a.localeCompare(b))
      .forEach((cat) => {
        sortedMap.set(cat, map.get(cat)!)
      })
    return sortedMap
  }, [skills])

  const categoryList = useMemo(
    () => Array.from(skillsByCategory.keys()),
    [skillsByCategory]
  )

  // Filter skills by category pill + search query (matching name or aliases case-insensitively)
  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const result = new Map<string, SkillItem[]>()

    for (const [category, catSkills] of skillsByCategory.entries()) {
      if (selectedCategory !== "ALL" && category !== selectedCategory) continue

      const matchingSkills = q
        ? catSkills.filter(
            (s) =>
              s.name.toLowerCase().includes(q) ||
              s.aliases?.some((a) => a.toLowerCase().includes(q))
          )
        : catSkills

      if (matchingSkills.length > 0) {
        result.set(category, matchingSkills)
      }
    }
    return result
  }, [skillsByCategory, selectedCategory, searchQuery])

  const skillById = useMemo(() => {
    const map = new Map<number, SkillItem>()
    for (const s of skills) {
      map.set(s.id, s)
    }
    return map
  }, [skills])

  const toggleSkill = useCallback((id: number) => {
    setSelectedSkillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }, [])

  const removeSkill = useCallback((id: number) => {
    setSelectedSkillIds((prev) => prev.filter((item) => item !== id))
  }, [])

  const clearSkills = useCallback(() => {
    setSelectedSkillIds([])
  }, [])

  const handleCopyProfileLink = async () => {
    if (!selectedRoleId) return
    const params = new URLSearchParams()
    params.set("role", selectedRoleId)
    params.set("skills", selectedSkillIds.join(","))
    const fullUrl = `${window.location.origin}/student/skill-analysis?${params.toString()}`
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(fullUrl)
        setCopyFeedback("Copied your profile link to the clipboard.")
      } else {
        setCopyFeedback("Clipboard unavailable in this browser.")
      }
    } catch {
      setCopyFeedback("Could not copy automatically. Use Continue to copy from the address bar.")
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedRoleId || isPending) return

    const params = new URLSearchParams()
    params.set("role", selectedRoleId)
    params.set("skills", selectedSkillIds.join(","))

    startTransition(() => {
      router.push(`/student/skill-analysis?${params.toString()}`)
    })
  }

  const roleOptions = useMemo(() => {
    return [
      { label: "Choose a role", value: "" },
      ...roles.map((r) => ({ label: r.name, value: String(r.id) })),
    ]
  }, [roles])

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12 animate-page-enter">
      <PageHeader
        title="Skill Profile"
        standfirst="Build your saved skill list across categories, copy a shareable link, and compare your skills against live employer demand."
        showSyntheticBadge={false}
        meta={
          <SourceCaption
            scope={`${skills.length || 81} tracked skills across ${roles.length || 18} roles`}
            note="Saved locally in your browser (demo only, no accounts)"
          />
        }
      />

      {loading ? (
        <div className="rounded-2xl border border-border bg-card p-6 space-y-6">
          <div className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-11 w-full max-w-md rounded-full" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-11 w-full rounded-full" />
            <div className="flex flex-wrap gap-2 pt-2">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-24 rounded-full" />
              ))}
            </div>
          </div>
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : roles.length === 0 || skills.length === 0 ? (
        <EmptyState
          title="No catalog data found"
          description="Could not find roles or skills in the database."
        />
      ) : (
        <form onSubmit={handleSubmit} className="space-y-7">
          {/* Step 1: Target Role */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-resting space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="font-serif text-lg font-semibold text-foreground">
                  1. Choose your target role
                </h2>
                <p className="text-xs text-muted-foreground">
                  Required to calculate your readiness and closest course matches.
                </p>
              </div>
              {profileHydrated && (
                <span className="inline-flex items-center gap-1.5 text-xs text-positive-foreground font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                  <span>Saved on this device</span>
                </span>
              )}
            </div>

            <div className="max-w-md pt-1">
              <SelectField
                id="target-role"
                label="Target role"
                value={selectedRoleId}
                onChange={(v) => setSelectedRoleId(v)}
                options={roleOptions}
                className="w-full"
              />
            </div>
          </section>

          {/* Step 2: Skills Picker + Animated Tray */}
          <section className="space-y-4">
            <SectionHeader
              title="2. Skills you already have"
              subtitle="Filter by category or search by name or alias. Selecting zero skills is allowed."
              actions={
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-semibold text-foreground">
                    {selectedSkillIds.length} selected
                  </span>
                  {selectedSkillIds.length > 0 && (
                    <button
                      type="button"
                      onClick={clearSkills}
                      className="min-h-[44px] px-3 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      Clear all
                    </button>
                  )}
                </div>
              }
            />

            {/* "Your skills" tray with shared layoutId flying chips */}
            <div className="rounded-2xl border border-primary/20 bg-positive-subtle/50 p-4 shadow-resting space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Your skills ({selectedSkillIds.length})
              </div>
              {selectedSkillIds.length > 0 ? (
                <div className="flex flex-wrap gap-2 items-center pt-1">
                  {selectedSkillIds.map((id) => {
                    const item = skillById.get(id)
                    const label = item ? item.name : `Skill #${id}`
                    return (
                      <motion.span
                        key={id}
                        layout={!reducedMotion}
                        layoutId={reducedMotion ? undefined : `profile-chip-${id}`}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-positive-subtle px-3.5 py-1.5 text-xs font-medium text-positive-foreground border border-primary/25"
                      >
                        <Check className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span>{label}</span>
                        <button
                          type="button"
                          onClick={() => removeSkill(id)}
                          className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-primary/20 text-positive-foreground transition-colors"
                          aria-label={`Remove ${label}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </motion.span>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground py-2">
                  No skills picked yet. Tap any skill below to add it to your tray, or continue with 0 skills.
                </p>
              )}
            </div>

            {/* Category Filter Pills */}
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Filter skills by category"
            >
              <button
                type="button"
                aria-pressed={selectedCategory === "ALL"}
                onClick={() => setSelectedCategory("ALL")}
                className={`min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
                  selectedCategory === "ALL"
                    ? "bg-primary text-primary-foreground border-primary font-semibold"
                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60"
                }`}
              >
                All categories
              </button>
              {categoryList.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
                    selectedCategory === cat
                      ? "bg-primary text-primary-foreground border-primary font-semibold"
                      : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="student-skill-search"
                name="skillSearch"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search skills by name or alias"
                placeholder="Search skills by name or alias (e.g. Python, K8s, AWS, React)..."
                className="w-full min-h-[44px] rounded-full border border-border bg-card pl-10 pr-10 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Grouped Skill Catalog Picker */}
            <div className="space-y-5 max-h-[440px] overflow-y-auto pr-1">
              {Array.from(filteredCategories.entries()).length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  No skills matched &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                Array.from(filteredCategories.entries()).map(([category, catSkills]) => (
                  <div key={category} className="space-y-2">
                    <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                      {category}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {catSkills.map((s) => {
                        const isSelected = selectedSkillIds.includes(s.id)
                        return (
                          <button
                            key={s.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => toggleSkill(s.id)}
                            className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs transition-colors border ${
                              isSelected
                                ? "bg-primary text-primary-foreground border-primary font-semibold shadow-resting"
                                : "bg-card text-foreground border-border hover:border-primary/40 hover:bg-primary/[0.04]"
                            }`}
                          >
                            {isSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                            <span>{s.name}</span>
                            {s.aliases && s.aliases.length > 0 && (
                              <span
                                className={`text-[11px] ${
                                  isSelected ? "text-primary-foreground/85" : "text-muted-foreground"
                                }`}
                              >
                                ({s.aliases.join(", ")})
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Actions: Copy Profile Link + Continue to Skill Analysis */}
          <div className="pt-4 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleCopyProfileLink}
                disabled={!selectedRoleId}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:border-primary/40 hover:bg-muted/60 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              >
                <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Copy my profile link</span>
              </button>

              {!selectedRoleId && (
                <span className="text-xs text-muted-foreground">
                  Choose a target role above to copy or continue.
                </span>
              )}

              {copyFeedback && (
                <span
                  role="status"
                  aria-live="polite"
                  className="text-xs font-medium text-positive-foreground"
                >
                  {copyFeedback}
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={!selectedRoleId || isPending}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground shadow-resting hover:opacity-95 disabled:opacity-45 disabled:cursor-not-allowed transition-opacity"
            >
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Analyzing…</span>
                </>
              ) : (
                <>
                  <span>Continue to Skill Analysis</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
