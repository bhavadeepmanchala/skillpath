"use client"

import React, { useEffect, useState, useMemo, useCallback, useRef } from "react"
import Link from "next/link"
import {
  TrendingUp,
  TrendingDown,
  ArrowRight,
} from "lucide-react"
import {
  fetchDistricts,
  fetchTopSkills,
  fetchDemandTrends,
  isLowSample,
  type DistrictDemandItem,
  type DemandSkillsResponse,
  type DemandTrendsResponse,
} from "@/lib/demand-api"
import {
  PageHeader,
  FindingHeadline,
  BigNumber,
  FigureRow,
  SectionHeader,
  SourceCaption,
  TypographicRow,
  TypographicList,
  DeltaBadge,
  LowSampleBadge,
  Drawer,
  ErrorState,
  EmptyState,
  TableSkeleton,
  Skeleton,
  GeographicMapFilterBar,
  IndiaMap,
} from "@/components/ui-kit"
import {
  formatPercent,
  formatInteger,
} from "@/lib/findings"
import { filterDistrictsByQuery } from "@/lib/geo/india-map-logic"
import {
  applyDateRangeSelection,
  applyFromMonthChange,
  applyToMonthChange,
  clearMapFilterState,
  createDefaultMapFilterState,
  enumerateMonthsBetween,
  type MapFilterState,
} from "@/lib/geo/map-search"

interface ActiveDrawerDistrict {
  districtId: number
  name: string
  state?: string
  postings?: number
}

export default function GeographicInsightsPage() {
  // Single source of truth for filters (State, From, To, searchQuery)
  const [filters, setFilters] = useState<MapFilterState>(() =>
    createDefaultMapFilterState()
  )
  const [filterAnnouncement, setFilterAnnouncement] = useState<string>("")
  const [defaultRange, setDefaultRange] = useState<{ from: string; to: string } | null>(null)

  const { selectedState, fromDate, toDate, searchQuery } = filters

  // Districts data
  const [districts, setDistricts] = useState<DistrictDemandItem[]>([])
  const [districtsLoading, setDistrictsLoading] = useState(true)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)
  const [districtsError, setDistrictsError] = useState<string | null>(null)

  // List / highlight state
  const [showAll, setShowAll] = useState<boolean>(false)
  const [activeDistrictId, setActiveDistrictId] = useState<number | null>(null)
  const pendingScrollDistrictIdRef = useRef<number | null>(null)

  // Selected district drawer
  const [drawerDistrict, setDrawerDistrict] = useState<ActiveDrawerDistrict | null>(null)
  const [districtSkills, setDistrictSkills] = useState<DemandSkillsResponse | null>(null)
  const [districtTrends, setDistrictTrends] = useState<DemandTrendsResponse | null>(null)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [drawerError, setDrawerError] = useState<string | null>(null)

  // 1. Fetch districts for current From/To window
  const loadDistricts = useCallback(async () => {
    setDistrictsLoading(true)
    setDistrictsError(null)
    try {
      const data = await fetchDistricts({
        from: fromDate || undefined,
        to: toDate || undefined,
      })
      setDistricts(data.districts)
      setHasLoadedOnce(true)
      if ((!fromDate && !toDate) || !defaultRange) {
        if (data.from && data.to) {
          setDefaultRange((prev) =>
            prev && prev.from === data.from && prev.to === data.to
              ? prev
              : { from: data.from, to: data.to }
          )
        }
      }
    } catch {
      setDistrictsError("Could not load geographic district data. Is the backend running?")
    } finally {
      setDistrictsLoading(false)
    }
  }, [fromDate, toDate, defaultRange])

  useEffect(() => {
    loadDistricts()
  }, [loadDistricts])

  // 2. Shared opener: openDistrictDrawer(districtId, name)
  const openDistrictDrawer = useCallback(
    async (districtId?: number | string | null, name?: string) => {
      if (!districtId) return
      const numericId = Number(districtId)
      if (isNaN(numericId) || numericId <= 0) return

      const found = districts.find((d) => d.districtId === numericId)
      setDrawerDistrict({
        districtId: numericId,
        name: found?.name || name || `District #${numericId}`,
        state: found?.state,
        postings: found?.postings,
      })
      setDrawerLoading(true)
      setDrawerError(null)
      setDistrictSkills(null)
      setDistrictTrends(null)

      try {
        const [skillsRes, trendsRes] = await Promise.all([
          fetchTopSkills({ districtId: numericId, limit: 10 }),
          fetchDemandTrends({ districtId: numericId, limit: 5 }).catch(() => null),
        ])
        setDistrictSkills(skillsRes)
        setDistrictTrends(trendsRes)
      } catch {
        setDrawerError("Could not load district skill profile. Is the backend running?")
      } finally {
        setDrawerLoading(false)
      }
    },
    [districts]
  )

  // Derived state list & API-derived month catalog
  const stateList = useMemo(() => {
    const states = Array.from(new Set(districts.map((d) => d.state))).sort()
    return states
  }, [districts])

  const availableMonths = useMemo(
    () => enumerateMonthsBetween(defaultRange?.from, defaultRange?.to),
    [defaultRange]
  )

  // Unified filter handlers (shared across combobox, selects, chips, state clicks, Clear filters)
  const handleStateFilterChange = useCallback((nextState: string) => {
    setFilters((prev) => ({ ...prev, selectedState: nextState }))
  }, [])

  const handleSearchQueryChange = useCallback((nextQuery: string) => {
    setFilters((prev) => ({ ...prev, searchQuery: nextQuery }))
  }, [])

  const handleDateRangeChange = useCallback(
    (nextFrom: string, nextTo: string) => {
      setFilterAnnouncement("")
      setFilters((prev) =>
        applyDateRangeSelection(prev, nextFrom, nextTo, availableMonths)
      )
    },
    [availableMonths]
  )

  const handleFromMonthChange = useCallback(
    (nextFrom: string) => {
      setFilters((prev) => {
        const res = applyFromMonthChange(prev, nextFrom, availableMonths)
        setFilterAnnouncement(res.announcement)
        return res.nextState
      })
    },
    [availableMonths]
  )

  const handleToMonthChange = useCallback(
    (nextTo: string) => {
      setFilters((prev) => {
        const res = applyToMonthChange(prev, nextTo, availableMonths)
        setFilterAnnouncement(res.announcement)
        return res.nextState
      })
    },
    [availableMonths]
  )

  const handleClearAllFilters = useCallback(() => {
    setFilterAnnouncement("")
    setFilters(clearMapFilterState())
  }, [])

  // Filtered and sorted districts
  const filteredDistricts = useMemo(
    () => filterDistrictsByQuery(districts, selectedState, searchQuery),
    [districts, selectedState, searchQuery]
  )

  // Progressive disclosure: top 10 by default
  const visibleDistricts = useMemo(() => {
    if (showAll || filteredDistricts.length <= 10) return filteredDistricts
    return filteredDistricts.slice(0, 10)
  }, [filteredDistricts, showAll])

  // Focus & scroll a ranked district row into view when selected from map combobox (no drawer)
  const handleFocusDistrictFromSearch = useCallback(
    (district: DistrictDemandItem) => {
      setActiveDistrictId(district.districtId)
      const idx = filteredDistricts.findIndex(
        (d) => d.districtId === district.districtId
      )
      if (idx >= 10 && !showAll) {
        pendingScrollDistrictIdRef.current = district.districtId
        setShowAll(true)
        return
      }
      pendingScrollDistrictIdRef.current = null
      requestAnimationFrame(() => {
        const el = document.getElementById(`district-row-${district.districtId}`)
        el?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      })
    },
    [filteredDistricts, showAll]
  )

  const focusRequestSeqRef = useRef(0)
  const [focusDistrictRequest, setFocusDistrictRequest] = useState<{
    district: DistrictDemandItem
    action: "frame" | "focus-dot"
    seq: number
  } | null>(null)

  const handleSelectDistrictSuggestion = useCallback(
    (district: DistrictDemandItem) => {
      focusRequestSeqRef.current += 1
      setFocusDistrictRequest({
        district,
        action: "frame",
        seq: focusRequestSeqRef.current,
      })
      handleFocusDistrictFromSearch(district)
    },
    [handleFocusDistrictFromSearch]
  )

  const handleEnterFirstMatch = useCallback((district: DistrictDemandItem) => {
    focusRequestSeqRef.current += 1
    setFocusDistrictRequest({
      district,
      action: "focus-dot",
      seq: focusRequestSeqRef.current,
    })
  }, [])

  useEffect(() => {
    const targetId = pendingScrollDistrictIdRef.current
    if (!targetId) return
    const isRendered = visibleDistricts.some((d) => d.districtId === targetId)
    if (!isRendered) return
    pendingScrollDistrictIdRef.current = null
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(`district-row-${targetId}`)
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    })
    return () => cancelAnimationFrame(raf)
  }, [visibleDistricts])

  // Aggregate volume
  const totalPostingsInScope = useMemo(() => {
    return filteredDistricts.reduce((acc, d) => acc + d.postings, 0)
  }, [filteredDistricts])

  const maxDistrictPostings = useMemo(() => {
    if (districts.length === 0) return 1
    return Math.max(...districts.map((d) => d.postings), 1)
  }, [districts])

  const medianDistrictPostings = useMemo(() => {
    if (filteredDistricts.length === 0) return 0
    const mid = Math.floor(filteredDistricts.length / 2)
    return filteredDistricts[mid].postings
  }, [filteredDistricts])

  // Finding sentence calculation
  const findingHeadline = useMemo(() => {
    if (filteredDistricts.length === 0) {
      return "Analyzing spatial concentration of workforce hiring demand across India."
    }
    const top = filteredDistricts[0]
    const topPct = totalPostingsInScope > 0 ? (top.postings / totalPostingsInScope) * 100 : 0
    const scopeName = selectedState === "ALL" ? "nationally" : `in ${selectedState}`

    return `${top.name} (${top.state}) leads employer hiring volume ${scopeName} with ${formatInteger(
      top.postings
    )} postings (${topPct.toFixed(1)}% of evaluated demand).`
  }, [filteredDistricts, totalPostingsInScope, selectedState])

  return (
    <div className="space-y-1.5 -mt-2 sm:-mt-3 animate-page-enter">
      {/* 1. Page Header with standfirst */}
      <PageHeader
        title="Geographic Insights"
        standfirst="Spatial concentration of hiring demand across 40 monitored districts in 16 Indian states."
        showSyntheticBadge={false}
        className="pb-1 space-y-0.5"
      />

      {/* 2. Finding Headline & Open FigureRow */}
      <section className="space-y-1">
        {districtsLoading && !hasLoadedOnce ? (
          <div className="space-y-2">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ) : (
          <FindingHeadline
            kicker="Geographic Concentration Finding"
            sentence={findingHeadline}
          >
            <SourceCaption
              scope={selectedState === "ALL" ? "All 16 States (40 Districts)" : `State: ${selectedState}`}
              window={
                fromDate && toDate
                  ? `${fromDate} to ${toDate}`
                  : fromDate
                  ? `From ${fromDate}`
                  : toDate
                  ? `Up to ${toDate}`
                  : "18-month observation horizon"
              }
              note="Aggregated from synthetic job postings across reporting districts"
            />
          </FindingHeadline>
        )}

        <FigureRow columns={4} className="py-0.5 gap-y-1.5">
          <BigNumber
            label="Total Postings in Scope"
            rawValue={totalPostingsInScope}
            footnote="Active openings evaluated"
          />
          <BigNumber
            label="Districts Monitored"
            rawValue={filteredDistricts.length}
            footnote={selectedState === "ALL" ? "All 40 regional hubs" : `In ${selectedState}`}
          />
          <BigNumber
            label="Leading Regional Hub"
            value={filteredDistricts[0] ? filteredDistricts[0].name : "—"}
            footnote={filteredDistricts[0] ? `${formatInteger(filteredDistricts[0].postings)} postings` : "Top demand center"}
          />
          <BigNumber
            label="Median District Postings"
            rawValue={medianDistrictPostings}
            footnote="Middle reporting center"
          />
        </FigureRow>
      </section>

      {/* ===================================================================== */}
      {/* Full-width Filter Bar + Sticky Map (7/12) & Ranked List (5/12)       */}
      {/* ===================================================================== */}
      <section className="space-y-2">
        {districtsLoading && !hasLoadedOnce ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start pt-1">
            <div className="lg:col-span-7 space-y-3">
              <Skeleton className="h-5 w-64" />
              <Skeleton className="geo-map-panel-height w-full rounded-[12px]" />
              <Skeleton className="h-4 w-full" />
            </div>
            <div className="lg:col-span-5 space-y-3">
              <Skeleton className="h-6 w-56" />
              <TableSkeleton rows={10} cols={4} />
            </div>
          </div>
        ) : districtsError ? (
          <div className="pt-4">
            <ErrorState message={districtsError} onRetry={loadDistricts} />
          </div>
        ) : districts.length === 0 ? (
          <div className="pt-4">
            <EmptyState
              title="No districts matched criteria"
              description="No geographic demand records were returned for the selected date window."
            />
          </div>
        ) : (
          <>
            <GeographicMapFilterBar
              districts={districts}
              filteredDistricts={filteredDistricts}
              monitoredStates={stateList}
              selectedState={selectedState}
              onSelectState={handleStateFilterChange}
              searchQuery={searchQuery}
              onSearchChange={handleSearchQueryChange}
              availableMonths={availableMonths}
              monthsLoading={districtsLoading && availableMonths.length === 0}
              fromDate={fromDate}
              toDate={toDate}
              defaultFromDate={defaultRange?.from ?? null}
              defaultToDate={defaultRange?.to ?? null}
              onChangeDateRange={handleDateRangeChange}
              onFromMonthChange={handleFromMonthChange}
              onToMonthChange={handleToMonthChange}
              onClearFilters={handleClearAllFilters}
              filterAnnouncement={filterAnnouncement}
              onSelectDistrictSuggestion={handleSelectDistrictSuggestion}
              onEnterFirstMatch={handleEnterFirstMatch}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-7 min-w-0 w-full geo-map-sticky">
                <IndiaMap
                  showFilterBar={false}
                  focusDistrictRequest={focusDistrictRequest}
                  districts={filteredDistricts}
                  allDistricts={districts}
                  monitoredStates={stateList}
                  maxPostings={maxDistrictPostings}
                  selectedState={selectedState}
                  onSelectState={handleStateFilterChange}
                  searchQuery={searchQuery}
                  onSearchChange={handleSearchQueryChange}
                  availableMonths={availableMonths}
                  monthsLoading={districtsLoading && availableMonths.length === 0}
                  fromDate={fromDate}
                  toDate={toDate}
                  defaultFromDate={defaultRange?.from ?? null}
                  defaultToDate={defaultRange?.to ?? null}
                  onChangeDateRange={handleDateRangeChange}
                  onFromMonthChange={handleFromMonthChange}
                  onToMonthChange={handleToMonthChange}
                  onClearFilters={handleClearAllFilters}
                  filterAnnouncement={filterAnnouncement}
                  onFocusDistrictFromSearch={handleFocusDistrictFromSearch}
                  activeDistrictId={activeDistrictId}
                  selectedDistrictId={drawerDistrict?.districtId ?? null}
                  onHoverDistrict={setActiveDistrictId}
                  onSelectDistrict={(d) => openDistrictDrawer(d.districtId, d.name)}
                  totalPostingsInScope={totalPostingsInScope}
                  rankedListId="ranked-district-list"
                  className="flex flex-col flex-1 min-h-0"
                />
              </div>

            <div id="ranked-district-list" className="lg:col-span-5 min-w-0 space-y-1.5">
              <SectionHeader
                title={`Ranked Hiring Volume by District (${filteredDistricts.length} Districts)`}
                subtitle="Ranked comparison of synthetic job openings. Click any dot or row to inspect district skill demand."
                className="border-t-0 pt-0 pb-0.5"
              />

              {filteredDistricts.length === 0 ? (
                <EmptyState
                  title={
                    searchQuery.trim()
                      ? `No district matches "${searchQuery.trim()}"`
                      : "No districts matched criteria"
                  }
                  description="Try adjusting your search keywords or clearing the state filter."
                />
              ) : (
                <TypographicList
                  totalCount={filteredDistricts.length}
                  visibleCount={visibleDistricts.length}
                  showAll={showAll}
                  onToggleShowAll={() => setShowAll((prev) => !prev)}
                  itemLabel="monitored districts"
                >
                  {visibleDistricts.map((d, index) => {
                    const barPct = Math.min(
                      100,
                      Math.max(4, Math.round((d.postings / maxDistrictPostings) * 100))
                    )
                    const shareOfScope =
                      totalPostingsInScope > 0
                        ? (d.postings / totalPostingsInScope) * 100
                        : 0
                    const isHighlighted =
                      activeDistrictId === d.districtId ||
                      drawerDistrict?.districtId === d.districtId

                    return (
                      <TypographicRow
                        key={d.districtId}
                        id={`district-row-${d.districtId}`}
                        rank={index + 1}
                        title={d.name}
                        subtitle={d.state}
                        staggerIndex={index}
                        active={isHighlighted}
                        badges={isLowSample(d.postings) ? <LowSampleBadge /> : undefined}
                        primaryFigure={`${formatInteger(d.postings)} postings`}
                        secondaryFigure={`${shareOfScope.toFixed(1)}%`}
                        onClick={() => openDistrictDrawer(d.districtId, d.name)}
                        onMouseEnter={() => setActiveDistrictId(d.districtId)}
                        onMouseLeave={() =>
                          setActiveDistrictId((prev) =>
                            prev === d.districtId ? null : prev
                          )
                        }
                        onFocus={() => setActiveDistrictId(d.districtId)}
                        onBlur={() =>
                          setActiveDistrictId((prev) =>
                            prev === d.districtId ? null : prev
                          )
                        }
                        className="min-h-[44px] py-1 [&>div]:space-y-1"
                        visual={
                          <div
                            className="h-1 w-full rounded-full bg-muted/60 overflow-hidden"
                            aria-hidden="true"
                          >
                            <div
                              className="h-full rounded-full bg-primary/80 transition-all duration-300"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        }
                      />
                    )
                  })}
                </TypographicList>
              )}
            </div>
          </div>
          </>
        )}
      </section>

      {/* 4. Per-District Detail Drawer (1-click drilldown) */}
      <Drawer
        isOpen={Boolean(drawerDistrict)}
        onClose={() => setDrawerDistrict(null)}
        title={drawerDistrict?.name || "District Details"}
        subtitle={
          drawerDistrict && drawerDistrict.districtId > 0
            ? `${drawerDistrict.state || "Monitored District"}${drawerDistrict.postings !== undefined
              ? ` · ${formatInteger(drawerDistrict.postings)} total job postings`
              : ""
            }`
            : undefined
        }
        width="w-[min(520px,100vw)]"
      >
        {!drawerDistrict || drawerDistrict.districtId <= 0 ? (
          <EmptyState
            title="No district selected"
            description="Click any district row to view its skill demand profile."
          />
        ) : drawerLoading ? (
          <div className="space-y-4">
            <TableSkeleton rows={5} cols={3} />
            <TableSkeleton rows={4} cols={2} />
          </div>
        ) : drawerError ? (
          <ErrorState
            message={drawerError}
            onRetry={() => openDistrictDrawer(drawerDistrict.districtId, drawerDistrict.name)}
            compact
          />
        ) : (!districtSkills || districtSkills.skills.length === 0) &&
          (!districtTrends || (districtTrends.rising.length === 0 && districtTrends.declining.length === 0)) ? (
          <EmptyState
            title="No district data"
            description="No skill records available for this district."
          />
        ) : (
          <div className="space-y-6 text-xs">
            {/* Top 10 Required Skills */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-foreground uppercase tracking-wider text-[11px]">
                  Top 10 Required Skills in {drawerDistrict.name}
                </h4>
                {districtSkills && (
                  <span className="text-[11px] text-muted-foreground font-mono">
                    {formatInteger(districtSkills.totalPostingsInScope)} postings
                  </span>
                )}
              </div>

              {!districtSkills || districtSkills.skills.length === 0 ? (
                <p className="text-muted-foreground italic p-2 border border-dashed rounded">
                  No skills recorded.
                </p>
              ) : (
                <div className="border border-border rounded-lg overflow-hidden divide-y divide-border">
                  {districtSkills.skills.slice(0, 10).map((s, idx) => (
                    <div key={s.skillId} className="flex items-center justify-between p-2.5 hover:bg-muted/30">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] text-muted-foreground w-4">{idx + 1}</span>
                        <span className="font-medium text-foreground break-words">{s.name}</span>
                        <span className="text-[10px] text-muted-foreground hidden sm:inline">({s.category})</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono shrink-0">
                        <span className="text-muted-foreground text-[11px]">
                          {formatInteger(s.postingsWithSkill)}
                        </span>
                        <span className="font-bold text-primary tabular-nums">
                          {formatPercent(s.share)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Emerging & Contracting Trajectory in District */}
            {districtTrends && (
              <div className="space-y-4 pt-2 border-t border-border">
                <h4 className="font-semibold text-foreground uppercase tracking-wider text-[11px]">
                  Emerging & Contracting Skills ({districtTrends.window} Months Horizon)
                </h4>

                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Rising */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-positive-foreground flex items-center gap-1">
                      <TrendingUp className="h-3.5 w-3.5 text-positive" aria-hidden="true" /> Top Rising Skills
                    </span>
                    {districtTrends.rising.length === 0 ? (
                      <p className="text-muted-foreground italic text-[11px] p-2 border border-dashed rounded">
                        No rising skills met volume threshold.
                      </p>
                    ) : (
                      <div className="border border-border rounded-md divide-y divide-border overflow-hidden">
                        {districtTrends.rising.slice(0, 5).map((r) => (
                          <div key={r.skillId} className="flex items-center justify-between gap-2 p-2">
                            <span className="font-medium text-foreground break-words text-[11px]">{r.name}</span>
                            <DeltaBadge value={r.change} size="sm" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Declining */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-negative-foreground flex items-center gap-1">
                      <TrendingDown className="h-3.5 w-3.5 text-negative" aria-hidden="true" /> Top Declining Skills
                    </span>
                    {districtTrends.declining.length === 0 ? (
                      <p className="text-muted-foreground italic text-[11px] p-2 border border-dashed rounded">
                        No declining skills met volume threshold.
                      </p>
                    ) : (
                      <div className="border border-border rounded-md divide-y divide-border overflow-hidden">
                        {districtTrends.declining.slice(0, 5).map((d) => (
                          <div key={d.skillId} className="flex items-center justify-between gap-2 p-2">
                            <span className="font-medium text-foreground break-words text-[11px]">{d.name}</span>
                            <DeltaBadge value={d.change} size="sm" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Quick Action Links */}
            <div className="pt-3 border-t border-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <Link
                href={`/policy/skill-demand?district=${drawerDistrict.districtId}`}
                className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline text-xs"
              >
                <span>View {drawerDistrict.name} skill demand</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>

              <Link
                href={`/policy/district-plan?district=${drawerDistrict.districtId}`}
                className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline text-xs"
              >
                <span>Open district training plan</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  )
}
