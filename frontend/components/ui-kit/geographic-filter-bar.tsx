"use client"

import React, { useEffect, useId, useMemo, useRef, useState } from "react"
import { Calendar, MapPin, Search, X } from "lucide-react"
import {
  applyDateRangeSelection,
  applyFromMonthChange,
  applyToMonthChange,
  buildMapSearchSuggestions,
  buildMonthOptions,
  formatDateRangeChipText,
  hasActiveMapFilters,
  type MapFilterState,
  type MapSearchSuggestion,
} from "@/lib/geo/map-search"
import { Skeleton } from "./skeleton"
import type { DistrictDemandItem } from "@/lib/demand-api"

export interface GeographicMapFilterBarProps {
  /** Monitored districts catalog used for search combobox suggestions */
  districts: DistrictDemandItem[]
  /** Filtered districts used to focus top match on plain Enter */
  filteredDistricts?: DistrictDemandItem[]
  /** Backend state names listed in the State select */
  monitoredStates: string[]
  /** Active state filter ("ALL" or backend state name) */
  selectedState: string
  onSelectState?: (state: string) => void
  /** Active search input value */
  searchQuery: string
  onSearchChange?: (query: string) => void
  /** Available YYYY-MM months derived from API data */
  availableMonths?: string[]
  monthsLoading?: boolean
  fromDate?: string
  toDate?: string
  defaultFromDate?: string | null
  defaultToDate?: string | null
  onChangeDateRange?: (from: string, to: string) => void
  onFromMonthChange?: (from: string) => void
  onToMonthChange?: (to: string) => void
  onClearFilters?: () => void
  filterAnnouncement?: string
  /** Triggered when a user selects a specific district from the search combobox */
  onSelectDistrictSuggestion?: (district: DistrictDemandItem) => void
  /** Triggered when a user presses Enter in the search box without picking a suggestion */
  onEnterFirstMatch?: (district: DistrictDemandItem) => void
  className?: string
}

/**
 * Shared compact filter bar rendered directly above the Geographic Insights map + list
 * (and optionally inside standalone `<IndiaMap showFilterBar />`).
 *
 * Breakpoint layout:
 * - >= 1280px (xl): single compact Row A (`FIND OR FILTER`, `STATE`, `FROM`, `TO`, `Clear filters`) + Row B chips
 * - 1024-1279px (lg): `State`, `From`, `To` wrap together cleanly if needed; labels stay attached above controls
 * - < 640px (mobile): full-width search >= 44px, `State` full-width row, `From` + `To` side-by-side (`Clear filters` aligned right in labels row), then Row B chips
 */
export function GeographicMapFilterBar({
  districts,
  filteredDistricts,
  monitoredStates,
  selectedState,
  onSelectState,
  searchQuery,
  onSearchChange,
  availableMonths = [],
  monthsLoading = false,
  fromDate = "",
  toDate = "",
  defaultFromDate = null,
  defaultToDate = null,
  onChangeDateRange,
  onFromMonthChange,
  onToMonthChange,
  onClearFilters,
  filterAnnouncement = "",
  onSelectDistrictSuggestion,
  onEnterFirstMatch,
  className = "",
}: GeographicMapFilterBarProps) {
  const searchInputId = useId()
  const stateSelectId = useId()
  const fromSelectId = useId()
  const toSelectId = useId()
  const listboxId = useId()

  const comboboxWrapperRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const optionRefs = useRef<Map<number, HTMLButtonElement>>(new Map())

  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false)
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1)
  const [localAnnouncement, setLocalAnnouncement] = useState("")

  const monthOptions = useMemo(
    () => buildMonthOptions(availableMonths),
    [availableMonths]
  )
  const stateOptions = useMemo(
    () =>
      [...monitoredStates]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "en")),
    [monitoredStates]
  )

  const searchSuggestions = useMemo(
    () =>
      buildMapSearchSuggestions({
        query: searchQuery,
        districts,
        availableMonths,
        currentFromDate: fromDate,
        currentToDate: toDate,
      }),
    [searchQuery, districts, availableMonths, fromDate, toDate]
  )

  const activeSuggestion =
    activeSuggestionIndex >= 0 &&
    activeSuggestionIndex < searchSuggestions.flatItems.length
      ? searchSuggestions.flatItems[activeSuggestionIndex]
      : null

  useEffect(() => {
    if (activeSuggestionIndex >= searchSuggestions.flatItems.length) {
      setActiveSuggestionIndex(-1)
    }
  }, [searchSuggestions.flatItems.length, activeSuggestionIndex])

  useEffect(() => {
    if (activeSuggestionIndex < 0) return
    optionRefs.current
      .get(activeSuggestionIndex)
      ?.scrollIntoView({ block: "nearest" })
  }, [activeSuggestionIndex])

  useEffect(() => {
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (!comboboxWrapperRef.current) return
      if (!comboboxWrapperRef.current.contains(e.target as Node)) {
        setIsSuggestionsOpen(false)
        setActiveSuggestionIndex(-1)
      }
    }
    document.addEventListener("pointerdown", handleOutsidePointerDown)
    return () =>
      document.removeEventListener("pointerdown", handleOutsidePointerDown)
  }, [])

  const applySharedDateRange = (nextFrom: string, nextTo: string) => {
    const currentState: MapFilterState = {
      selectedState,
      fromDate,
      toDate,
      searchQuery,
    }
    const next = applyDateRangeSelection(
      currentState,
      nextFrom,
      nextTo,
      availableMonths
    )
    setLocalAnnouncement("")
    onChangeDateRange?.(next.fromDate, next.toDate)
  }

  const handleSelectFromMonth = (nextFrom: string) => {
    if (onFromMonthChange) {
      onFromMonthChange(nextFrom)
      return
    }
    const res = applyFromMonthChange(
      { selectedState, fromDate, toDate, searchQuery },
      nextFrom,
      availableMonths
    )
    setLocalAnnouncement(res.announcement)
    onChangeDateRange?.(res.nextState.fromDate, res.nextState.toDate)
  }

  const handleSelectToMonth = (nextTo: string) => {
    if (onToMonthChange) {
      onToMonthChange(nextTo)
      return
    }
    const res = applyToMonthChange(
      { selectedState, fromDate, toDate, searchQuery },
      nextTo,
      availableMonths
    )
    setLocalAnnouncement(res.announcement)
    onChangeDateRange?.(res.nextState.fromDate, res.nextState.toDate)
  }

  const handleClearAll = () => {
    setLocalAnnouncement("")
    if (onClearFilters) {
      onClearFilters()
    } else {
      onSelectState?.("ALL")
      onChangeDateRange?.("", "")
      onSearchChange?.("")
    }
  }

  const handleSelectSuggestion = (item: MapSearchSuggestion) => {
    setIsSuggestionsOpen(false)
    setActiveSuggestionIndex(-1)

    if (item.kind === "state") {
      onSearchChange?.("")
      onSelectState?.(item.state)
      return
    }

    if (item.kind === "district") {
      onSelectDistrictSuggestion?.(item.district as DistrictDemandItem)
      return
    }

    if (item.kind === "month-preset" || item.kind === "month-action") {
      applySharedDateRange(item.from, item.to)
      if (searchQuery.trim().length > 0) {
        onSearchChange?.("")
      }
    }
  }

  const handleComboboxKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const total = searchSuggestions.flatItems.length

    if (e.key === "ArrowDown") {
      e.preventDefault()
      if (!isSuggestionsOpen) {
        setIsSuggestionsOpen(true)
        setActiveSuggestionIndex(total > 0 ? 0 : -1)
      } else if (total > 0) {
        setActiveSuggestionIndex((prev) => (prev + 1) % total)
      }
      return
    }

    if (e.key === "ArrowUp") {
      e.preventDefault()
      if (!isSuggestionsOpen) {
        setIsSuggestionsOpen(true)
        setActiveSuggestionIndex(total > 0 ? total - 1 : -1)
      } else if (total > 0) {
        setActiveSuggestionIndex((prev) => (prev - 1 + total) % total)
      }
      return
    }

    if (e.key === "Home" && isSuggestionsOpen && total > 0) {
      e.preventDefault()
      setActiveSuggestionIndex(0)
      return
    }

    if (e.key === "End" && isSuggestionsOpen && total > 0) {
      e.preventDefault()
      setActiveSuggestionIndex(total - 1)
      return
    }

    if (e.key === "Escape") {
      if (isSuggestionsOpen) {
        e.preventDefault()
        setIsSuggestionsOpen(false)
        setActiveSuggestionIndex(-1)
      } else if (searchQuery) {
        e.preventDefault()
        onSearchChange?.("")
      }
      return
    }

    if (e.key === "Tab") {
      setIsSuggestionsOpen(false)
      setActiveSuggestionIndex(-1)
      return
    }

    if (e.key === "Enter") {
      if (isSuggestionsOpen && activeSuggestion) {
        e.preventDefault()
        handleSelectSuggestion(activeSuggestion)
      } else if (filteredDistricts && filteredDistricts.length > 0) {
        e.preventDefault()
        setIsSuggestionsOpen(false)
        onEnterFirstMatch?.(filteredDistricts[0])
      }
    }
  }

  const effectiveDefaultFrom = defaultFromDate ?? monthOptions[0]?.value ?? null
  const effectiveDefaultTo =
    defaultToDate ??
    (monthOptions.length > 0 ? monthOptions[monthOptions.length - 1].value : null)

  const dateRangeChipText = useMemo(
    () =>
      formatDateRangeChipText(
        fromDate,
        toDate,
        effectiveDefaultFrom,
        effectiveDefaultTo
      ),
    [fromDate, toDate, effectiveDefaultFrom, effectiveDefaultTo]
  )

  const showClearFilters = hasActiveMapFilters(
    { selectedState, fromDate, toDate, searchQuery },
    availableMonths
  )

  const effectiveFromSelectValue = fromDate || effectiveDefaultFrom || ""
  const effectiveToSelectValue = toDate || effectiveDefaultTo || ""
  const combinedFilterAnnouncement = filterAnnouncement || localAnnouncement
  const trimmedSearchChip = searchQuery.trim()

  const comboboxStatusMessage = isSuggestionsOpen
    ? searchSuggestions.flatItems.length === 0
      ? `No matching suggestions for ${searchQuery.trim()}`
      : `${searchSuggestions.flatItems.length} ${
          searchSuggestions.flatItems.length === 1 ? "suggestion" : "suggestions"
        } available across ${searchSuggestions.groups.length} ${
          searchSuggestions.groups.length === 1 ? "group" : "groups"
        }`
    : ""

  let runningOptionIndex = 0

  return (
    <div
      data-testid="geographic-filter-bar"
      className={`rounded-[12px] border border-border bg-surface px-3 py-1.5 space-y-1.5 ${className}`}
    >
      {/* Row A: Labels above controls; 1 line on >=1280px, clean wrap on 1024-1279px, compact 3-band grid below 640px */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap sm:items-end gap-x-2.5 gap-y-2">
        {/* Search Combobox */}
        <div
          ref={comboboxWrapperRef}
          className="relative w-full sm:w-full lg:flex-1 lg:min-w-[280px] min-w-0"
        >
          <label
            htmlFor={searchInputId}
            className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground mb-1"
          >
            FIND OR FILTER
          </label>
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              id={searchInputId}
              name="districtSearch"
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={isSuggestionsOpen}
              aria-controls={listboxId}
              aria-activedescendant={
                isSuggestionsOpen && activeSuggestion
                  ? activeSuggestion.id
                  : undefined
              }
              placeholder="District, state or month (e.g. sep 2026)"
              value={searchQuery}
              onFocus={() => setIsSuggestionsOpen(true)}
              onChange={(e) => {
                onSearchChange?.(e.target.value)
                setIsSuggestionsOpen(true)
                setActiveSuggestionIndex(-1)
              }}
              onKeyDown={handleComboboxKeyDown}
              className="w-full min-h-[44px] pl-9 pr-11 py-2 rounded-md border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  onSearchChange?.("")
                  setActiveSuggestionIndex(-1)
                  searchInputRef.current?.focus()
                }}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-[40px] w-[40px] items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <span className="sr-only" aria-live="polite">
            {comboboxStatusMessage}
          </span>

          {isSuggestionsOpen && (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Search suggestions"
              className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-80 overflow-y-auto rounded-lg border border-border bg-card shadow-lg divide-y divide-border/70"
            >
              {searchSuggestions.groups.length === 0 ? (
                <div className="px-3 py-3 text-xs text-muted-foreground">
                  No matching states, districts, or months.
                </div>
              ) : (
                searchSuggestions.groups.map((group) => {
                  const groupHeadingId = `${listboxId}-grp-${group.key}`
                  return (
                    <div
                      key={group.key}
                      role="group"
                      aria-labelledby={groupHeadingId}
                      className="py-1"
                    >
                      <div
                        id={groupHeadingId}
                        className="px-3 py-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground bg-surface/60"
                      >
                        {group.heading}
                      </div>
                      {group.items.map((item) => {
                        const optIdx = runningOptionIndex++
                        const isHighlighted = optIdx === activeSuggestionIndex
                        return (
                          <button
                            key={item.id}
                            id={item.id}
                            ref={(el) => {
                              if (el) optionRefs.current.set(optIdx, el)
                              else optionRefs.current.delete(optIdx)
                            }}
                            type="button"
                            role="option"
                            aria-selected={isHighlighted}
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setActiveSuggestionIndex(optIdx)}
                            onClick={() => handleSelectSuggestion(item)}
                            className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                              isHighlighted
                                ? "bg-positive-subtle text-foreground"
                                : "text-foreground hover:bg-muted/70"
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0 font-medium truncate">
                              {item.group === "months" ? (
                                <Calendar
                                  className="h-3.5 w-3.5 shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                              ) : (
                                <MapPin
                                  className="h-3.5 w-3.5 shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">{item.label}</span>
                            </span>
                            <span className="shrink-0 text-[11px] font-mono text-muted-foreground">
                              {item.secondaryLabel}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* Grouped State + From + To + Clear filters (never splits labels from controls) */}
        <div className="flex flex-col sm:flex-row sm:flex-nowrap sm:items-end gap-x-2.5 gap-y-2 w-full sm:w-full lg:w-auto shrink-0">
          {/* State Select */}
          <div className="w-full sm:flex-1 lg:w-[172px] lg:flex-initial min-w-0">
            <label
              htmlFor={stateSelectId}
              className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground mb-1"
            >
              STATE
            </label>
            <select
              id={stateSelectId}
              value={selectedState}
              onChange={(e) => onSelectState?.(e.target.value)}
              disabled={stateOptions.length === 0 && monthsLoading}
              className="w-full min-w-0 min-h-[44px] rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="ALL">All states</option>
              {stateOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {/* From & To side-by-side (<640px and >=640px); Clear filters aligned right on the labels row on <640px */}
          {monthsLoading && monthOptions.length === 0 ? (
            <div
              className="grid grid-cols-2 sm:flex sm:items-end gap-2.5 w-full sm:w-auto shrink-0"
              aria-busy="true"
            >
              <select
                id={fromSelectId}
                aria-label="From month"
                disabled
                className="sr-only"
              >
                <option value="">Loading months</option>
              </select>
              <select
                id={toSelectId}
                aria-label="To month"
                disabled
                className="sr-only"
              >
                <option value="">Loading months</option>
              </select>
              <div>
                <span className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                  FROM
                </span>
                <Skeleton className="h-[44px] w-full sm:w-[108px] rounded-md" />
              </div>
              <div>
                <span className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                  TO
                </span>
                <Skeleton className="h-[44px] w-full sm:w-[108px] rounded-md" />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:flex sm:items-end gap-2.5 w-full sm:w-auto shrink-0">
              <div className="min-w-0 sm:w-[108px]">
                <label
                  htmlFor={fromSelectId}
                  className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground mb-1"
                >
                  FROM
                </label>
                <select
                  id={fromSelectId}
                  value={effectiveFromSelectValue}
                  onChange={(e) => handleSelectFromMonth(e.target.value)}
                  disabled={monthsLoading || monthOptions.length === 0}
                  className="w-full min-h-[44px] rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {monthOptions.length === 0 ? (
                    <option value="">No months</option>
                  ) : (
                    monthOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="min-w-0 sm:w-[108px]">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor={toSelectId}
                    className="block text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    TO
                  </label>
                  {showClearFilters && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="sm:hidden inline-flex min-h-[44px] -my-4 items-center px-1.5 text-[11px] font-semibold text-primary hover:underline whitespace-nowrap rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
                <select
                  id={toSelectId}
                  value={effectiveToSelectValue}
                  onChange={(e) => handleSelectToMonth(e.target.value)}
                  disabled={monthsLoading || monthOptions.length === 0}
                  className="w-full min-h-[44px] rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {monthOptions.length === 0 ? (
                    <option value="">No months</option>
                  ) : (
                    monthOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>
          )}

          {showClearFilters && (
            <button
              type="button"
              onClick={handleClearAll}
              className="hidden sm:inline-flex min-h-[44px] items-center px-2 text-xs font-semibold text-primary hover:underline rounded-md shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear filters
            </button>
          )}
        </div>

        <p className="sr-only" aria-live="polite">
          {combinedFilterAnnouncement}
        </p>
      </div>

      {/* Row B: Dedicated Scope & Active Filter Chips row */}
      <nav
        aria-label="Map view scope"
        className="w-full flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60"
      >
        {selectedState === "ALL" ? (
          <span className="inline-flex min-h-[44px] items-center px-2 text-xs font-semibold text-foreground whitespace-nowrap shrink-0">
            All India
          </span>
        ) : (
          <button
            type="button"
            onClick={() => onSelectState?.("ALL")}
            className="inline-flex min-h-[44px] items-center rounded-md px-2 text-xs font-semibold text-primary hover:bg-positive-subtle whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            All India
          </button>
        )}

        {selectedState !== "ALL" && onSelectState && (
          <>
            <span
              aria-hidden="true"
              className="text-xs font-medium text-muted-foreground select-none"
            >
              &gt;
            </span>
            <button
              type="button"
              aria-label={`Remove ${selectedState} state filter`}
              onClick={() => onSelectState("ALL")}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-primary/40 bg-positive-subtle px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>{selectedState}</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        )}

        {dateRangeChipText && onChangeDateRange && (
          <button
            type="button"
            aria-label={`Remove ${dateRangeChipText} month filter`}
            onClick={() => {
              setLocalAnnouncement("")
              onChangeDateRange("", "")
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-primary/40 bg-positive-subtle px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{dateRangeChipText}</span>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {trimmedSearchChip && onSearchChange && (
          <button
            type="button"
            aria-label={`Remove search filter ${trimmedSearchChip}`}
            onClick={() => onSearchChange("")}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-primary/40 bg-positive-subtle px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Search: {trimmedSearchChip}</span>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </nav>
    </div>
  )
}
