import { describe, it, expect } from "vitest"
import {
  applyDateRangeSelection,
  applyFromMonthChange,
  applyToMonthChange,
  buildMapSearchSuggestions,
  buildMonthOptions,
  buildMonthPresets,
  clearMapFilterState,
  createDefaultMapFilterState,
  enumerateMonthsBetween,
  formatDateRangeChipText,
  formatMonthShort,
  hasActiveMapFilters,
  matchAvailableMonths,
} from "../geo/map-search"

const SAMPLE_DISTRICTS = [
  { districtId: 1, name: "Bengaluru Urban", state: "Karnataka", postings: 2500 },
  { districtId: 2, name: "Pune", state: "Maharashtra", postings: 2100 },
  { districtId: 3, name: "Mumbai Suburban", state: "Maharashtra", postings: 1950 },
  { districtId: 4, name: "Thane", state: "Maharashtra", postings: 1400 },
  { districtId: 5, name: "Madurai", state: "Tamil Nadu", postings: 920 },
  { districtId: 6, name: "Chennai", state: "Tamil Nadu", postings: 1850 },
  { districtId: 7, name: "Dharwad", state: "Karnataka", postings: 780 },
  { districtId: 8, name: "Malda", state: "West Bengal", postings: 410 },
]

// 18-month real API range crossing calendar year boundary
const API_MONTHS = enumerateMonthsBetween("2025-04", "2026-09")

describe("map-search", () => {
  it("enumerates real YYYY-MM months across year boundaries and formats labels", () => {
    expect(API_MONTHS).toHaveLength(18)
    expect(API_MONTHS[0]).toBe("2025-04")
    expect(API_MONTHS[9]).toBe("2026-01")
    expect(API_MONTHS[17]).toBe("2026-09")
    expect(formatMonthShort("2026-09")).toBe("Sep 2026")
    expect(formatMonthShort("2025-12")).toBe("Dec 2025")
    expect(enumerateMonthsBetween("invalid", "2026-09")).toEqual([])
  })

  it("matches months across short, full, month+year, ISO yyyy-mm, and mm/yyyy queries", () => {
    expect(matchAvailableMonths("sep", API_MONTHS)).toEqual(["2026-09", "2025-09"])
    expect(matchAvailableMonths("sept", API_MONTHS)).toEqual(["2026-09", "2025-09"])
    expect(matchAvailableMonths("september", API_MONTHS)).toEqual([
      "2026-09",
      "2025-09",
    ])
    expect(matchAvailableMonths("sep 2026", API_MONTHS)).toEqual(["2026-09"])
    expect(matchAvailableMonths("2026-09", API_MONTHS)).toEqual(["2026-09"])
    expect(matchAvailableMonths("09/2026", API_MONTHS)).toEqual(["2026-09"])
    expect(matchAvailableMonths("9/2025", API_MONTHS)).toEqual(["2025-09"])
    expect(matchAvailableMonths("dec 2025", API_MONTHS)).toEqual(["2025-12"])

    // Future or out-of-range months must not synthesize nonexistent months
    expect(matchAvailableMonths("sep 2030", API_MONTHS)).toEqual([])
    expect(matchAvailableMonths("2024-01", API_MONTHS)).toEqual([])
    // Short prefixes under 3 chars (like "ma") do not pollute district search with months
    expect(matchAvailableMonths("ma", API_MONTHS)).toEqual([])
  })

  it("computes real API-driven time-window presets including cross-year spans", () => {
    const presets = buildMonthPresets(API_MONTHS)
    expect(presets.map((p) => p.label)).toEqual([
      "Latest month",
      "Last 3 months",
      "Last 6 months",
      "Last 12 months",
      "All months",
    ])
    expect(presets[0]).toMatchObject({ from: "2026-09", to: "2026-09" })
    expect(presets[1]).toMatchObject({ from: "2026-07", to: "2026-09" })
    expect(presets[2]).toMatchObject({ from: "2026-04", to: "2026-09" })
    expect(presets[3]).toMatchObject({ from: "2025-10", to: "2026-09" })
    expect(presets[4]).toMatchObject({ from: "", to: "" })
  })

  it("builds grouped suggestions on empty focus and typed queries within limits", () => {
    const emptyRes = buildMapSearchSuggestions({
      query: "",
      districts: SAMPLE_DISTRICTS,
      availableMonths: API_MONTHS,
    })
    expect(emptyRes.groups.map((g) => g.heading)).toEqual(["Months", "Districts"])
    expect(emptyRes.groups[0].items).toHaveLength(5)
    expect(emptyRes.groups[1].items).toHaveLength(5)
    expect(emptyRes.groups[1].items[0].label).toBe("Bengaluru Urban, Karnataka")

    const maRes = buildMapSearchSuggestions({
      query: "ma",
      districts: SAMPLE_DISTRICTS,
      availableMonths: API_MONTHS,
    })
    expect(maRes.groups.map((g) => g.heading)).toEqual(["States", "Districts"])
    expect(maRes.groups[0].items.length).toBeLessThanOrEqual(3)
    expect(maRes.groups[0].items[0].label).toBe("Maharashtra")
    expect(maRes.groups[1].items.length).toBeLessThanOrEqual(5)

    const sepRes = buildMapSearchSuggestions({
      query: "sep 2026",
      districts: SAMPLE_DISTRICTS,
      availableMonths: API_MONTHS,
    })
    expect(sepRes.groups.map((g) => g.heading)).toEqual(["Months"])
    expect(sepRes.groups[0].items.map((i) => i.label)).toEqual([
      "Only Sep 2026",
      "From Sep 2026",
      "Up to Sep 2026",
    ])

    // Max 4 months (4 * 3 = 12 month actions) on broad year match "2026"
    const yearRes = buildMapSearchSuggestions({
      query: "2026",
      districts: SAMPLE_DISTRICTS,
      availableMonths: API_MONTHS,
    })
    const monthsGroup = yearRes.groups.find((g) => g.key === "months")
    expect(monthsGroup?.items).toHaveLength(12)
  })

  it("formats removable month chip text only when narrowed from default range", () => {
    expect(formatDateRangeChipText("", "", "2025-04", "2026-09")).toBeNull()
    expect(
      formatDateRangeChipText("2025-04", "2026-09", "2025-04", "2026-09")
    ).toBeNull()
    expect(
      formatDateRangeChipText("2026-09", "2026-09", "2025-04", "2026-09")
    ).toBe("Sep 2026")
    expect(
      formatDateRangeChipText("2026-07", "2026-09", "2025-04", "2026-09")
    ).toBe("Jul 2026 – Sep 2026")
  })

  it("builds chronological native month options, handles single/empty lists, auto-swaps From/To, and unifies combobox & select state", () => {
    expect(buildMonthOptions([])).toEqual([])
    expect(buildMonthOptions(["2026-09"])).toEqual([
      { value: "2026-09", label: "Sep 2026" },
    ])

    const opts = buildMonthOptions(["2026-09", "2025-04", "2026-01", "2025-04"])
    expect(opts).toEqual([
      { value: "2025-04", label: "Apr 2025" },
      { value: "2026-01", label: "Jan 2026" },
      { value: "2026-09", label: "Sep 2026" },
    ])

    // Auto-swap when To is set earlier than From (Sep 2026 -> To Jul 2026 swaps to Jul 2026 – Sep 2026)
    const base = {
      ...createDefaultMapFilterState(),
      fromDate: "2026-09",
      toDate: "2026-09",
    }
    const swappedTo = applyToMonthChange(base, "2026-07", API_MONTHS)
    expect(swappedTo.swapped).toBe(true)
    expect(swappedTo.nextState.fromDate).toBe("2026-07")
    expect(swappedTo.nextState.toDate).toBe("2026-09")
    expect(swappedTo.announcement).toBe("Period set to Jul 2026 to Sep 2026")

    // Auto-swap when From is set later than To
    const narrowedTo = {
      ...createDefaultMapFilterState(),
      fromDate: "2025-04",
      toDate: "2026-03",
    }
    const swappedFrom = applyFromMonthChange(narrowedTo, "2026-08", API_MONTHS)
    expect(swappedFrom.swapped).toBe(true)
    expect(swappedFrom.nextState.fromDate).toBe("2026-03")
    expect(swappedFrom.nextState.toDate).toBe("2026-08")
    expect(swappedFrom.announcement).toBe("Period set to Mar 2026 to Aug 2026")

    // Combobox Only / From / Up to produce identical state as Row 2 selects
    const suggestions = buildMapSearchSuggestions({
      query: "sep 2026",
      districts: SAMPLE_DISTRICTS,
      availableMonths: API_MONTHS,
    })
    const monthActions = suggestions.flatItems.filter((i) => i.kind === "month-action")
    const onlyAction = monthActions.find((a) => a.label === "Only Sep 2026")!
    const fromAction = monthActions.find((a) => a.label === "From Sep 2026")!
    const upToAction = monthActions.find((a) => a.label === "Up to Sep 2026")!

    const stateViaComboOnly = applyDateRangeSelection(
      createDefaultMapFilterState(),
      onlyAction.from,
      onlyAction.to,
      API_MONTHS
    )
    const stateViaSelectOnly = applyFromMonthChange(
      createDefaultMapFilterState(),
      "2026-09",
      API_MONTHS
    ).nextState
    expect(stateViaComboOnly).toEqual(stateViaSelectOnly)

    const stateViaComboFrom = applyDateRangeSelection(
      createDefaultMapFilterState(),
      fromAction.from,
      fromAction.to,
      API_MONTHS
    )
    expect(stateViaComboFrom).toEqual(stateViaSelectOnly)

    // "Up to Sep 2026" covers earliest..latest => normalizes to full range ("", "")
    const stateViaComboUpTo = applyDateRangeSelection(
      createDefaultMapFilterState(),
      upToAction.from,
      upToAction.to,
      API_MONTHS
    )
    expect(stateViaComboUpTo).toEqual(createDefaultMapFilterState())

    // Clear filters resets State, period, and searchQuery
    const dirty = {
      selectedState: "Karnataka",
      fromDate: "2026-07",
      toDate: "2026-09",
      searchQuery: "bengaluru",
    }
    expect(hasActiveMapFilters(dirty, API_MONTHS)).toBe(true)
    const cleared = clearMapFilterState()
    expect(hasActiveMapFilters(cleared, API_MONTHS)).toBe(false)
    expect(cleared).toEqual(createDefaultMapFilterState())
  })
})
