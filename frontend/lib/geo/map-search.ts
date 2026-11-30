export interface SearchDistrictInput {
  districtId: number
  name: string
  state: string
  postings: number
}

export type MapSuggestionKind =
  | "state"
  | "district"
  | "month-preset"
  | "month-action"

export type MapSuggestionGroupKey = "months" | "states" | "districts"

export interface StateSuggestion {
  id: string
  kind: "state"
  group: "states"
  state: string
  districtCount: number
  totalPostings: number
  label: string
  secondaryLabel: string
}

export interface DistrictSuggestion {
  id: string
  kind: "district"
  group: "districts"
  district: SearchDistrictInput
  label: string
  secondaryLabel: string
}

export interface MonthPresetSuggestion {
  id: string
  kind: "month-preset"
  group: "months"
  presetId: "latest" | "last-3" | "last-6" | "last-12" | "all"
  label: string
  secondaryLabel: string
  from: string
  to: string
}

export interface MonthActionSuggestion {
  id: string
  kind: "month-action"
  group: "months"
  action: "only" | "from" | "to"
  month: string
  label: string
  secondaryLabel: string
  from: string
  to: string
}

export type MapSearchSuggestion =
  | StateSuggestion
  | DistrictSuggestion
  | MonthPresetSuggestion
  | MonthActionSuggestion

export interface MapSearchGroup {
  key: MapSuggestionGroupKey
  heading: string
  items: MapSearchSuggestion[]
}

export interface MapSearchResults {
  groups: MapSearchGroup[]
  flatItems: MapSearchSuggestion[]
}

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

const MONTH_LONG_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const

const MONTH_ALIASES: readonly (readonly string[])[] = [
  ["jan", "january"],
  ["feb", "february"],
  ["mar", "march"],
  ["apr", "april"],
  ["may"],
  ["jun", "june"],
  ["jul", "july"],
  ["aug", "august"],
  ["sep", "sept", "september"],
  ["oct", "october"],
  ["nov", "november"],
  ["dec", "december"],
]

/**
 * Parses a "YYYY-MM" string into numeric year and 1-based month.
 */
export function parseYearMonth(
  ym: string | null | undefined
): { year: number; month: number } | null {
  if (!ym) return null
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null
  }
  return { year, month }
}

/**
 * Enumerates ascending "YYYY-MM" months from `fromYm` to `toYm` inclusive.
 * Derived strictly from API bounds rather than hardcoded calendar dates.
 */
export function enumerateMonthsBetween(
  fromYm: string | null | undefined,
  toYm: string | null | undefined
): string[] {
  const start = parseYearMonth(fromYm)
  const end = parseYearMonth(toYm)
  if (!start || !end) return []

  const startTotal = start.year * 12 + (start.month - 1)
  const endTotal = end.year * 12 + (end.month - 1)
  const lo = Math.min(startTotal, endTotal)
  const hi = Math.max(startTotal, endTotal)

  const out: string[] = []
  const maxMonths = 240
  for (let idx = lo; idx <= hi && out.length < maxMonths; idx += 1) {
    const year = Math.floor(idx / 12)
    const month = (idx % 12) + 1
    out.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`)
  }
  return out
}

/**
 * Formats "YYYY-MM" as "Sep 2026" without timezone drift.
 */
export function formatMonthShort(ym: string | null | undefined): string {
  const parsed = parseYearMonth(ym)
  if (!parsed) return ym ?? ""
  return `${MONTH_SHORT_NAMES[parsed.month - 1]} ${parsed.year}`
}

/**
 * Formats the active date window chip text (e.g. "Sep 2026" or "Jul 2026 – Sep 2026"),
 * returning null when the active filter represents the full default API window.
 */
export function formatDateRangeChipText(
  fromDate: string,
  toDate: string,
  defaultFrom: string | null,
  defaultTo: string | null
): string | null {
  const trimmedFrom = fromDate.trim()
  const trimmedTo = toDate.trim()
  if (!trimmedFrom && !trimmedTo) return null

  const effFrom = trimmedFrom || defaultFrom || trimmedTo
  const effTo = trimmedTo || defaultTo || trimmedFrom

  if (defaultFrom && defaultTo && effFrom === defaultFrom && effTo === defaultTo) {
    return null
  }

  if (effFrom && effTo) {
    if (effFrom === effTo) return formatMonthShort(effFrom)
    return `${formatMonthShort(effFrom)} – ${formatMonthShort(effTo)}`
  }
  if (effFrom) return `From ${formatMonthShort(effFrom)}`
  if (effTo) return `Up to ${formatMonthShort(effTo)}`
  return null
}

export interface MonthOption {
  value: string
  label: string
}

export interface MapFilterState {
  selectedState: string
  fromDate: string
  toDate: string
  searchQuery: string
}

export function createDefaultMapFilterState(): MapFilterState {
  return {
    selectedState: "ALL",
    fromDate: "",
    toDate: "",
    searchQuery: "",
  }
}

/**
 * Builds chronological native select options ("YYYY-MM" -> "Sep 2026")
 * strictly from the real months returned by the API.
 */
export function buildMonthOptions(
  availableMonths: readonly string[]
): MonthOption[] {
  const uniqueSorted = Array.from(
    new Set(availableMonths.filter((m) => parseYearMonth(m) !== null))
  ).sort()
  return uniqueSorted.map((ym) => ({
    value: ym,
    label: formatMonthShort(ym),
  }))
}

/**
 * Normalizes a `[from, to]` selection against the full API bounds:
 * when `from === earliest` and `to === latest` (or both empty), stores `""` / `""`.
 */
export function normalizeDateRangeForBounds(
  from: string,
  to: string,
  availableMonths: readonly string[]
): { fromDate: string; toDate: string } {
  const sorted = Array.from(
    new Set(availableMonths.filter((m) => parseYearMonth(m) !== null))
  ).sort()
  if (sorted.length === 0) {
    return { fromDate: from.trim(), toDate: to.trim() }
  }
  const earliest = sorted[0]
  const latest = sorted[sorted.length - 1]
  const effFrom = from.trim() || earliest
  const effTo = to.trim() || latest
  if (effFrom === earliest && effTo === latest) {
    return { fromDate: "", toDate: "" }
  }
  return { fromDate: effFrom, toDate: effTo }
}

/**
 * Applies a From-month select change. If `nextFrom` is later than current effective `To`,
 * swaps the two endpoints automatically and returns a polite aria-live announcement.
 */
export function applyFromMonthChange(
  state: MapFilterState,
  nextFrom: string,
  availableMonths: readonly string[]
): { nextState: MapFilterState; swapped: boolean; announcement: string } {
  const sorted = Array.from(
    new Set(availableMonths.filter((m) => parseYearMonth(m) !== null))
  ).sort()
  const latest = sorted[sorted.length - 1] ?? ""
  const currentTo = state.toDate.trim() || latest

  if (nextFrom && currentTo && nextFrom > currentTo) {
    const normalized = normalizeDateRangeForBounds(currentTo, nextFrom, sorted)
    return {
      nextState: { ...state, ...normalized },
      swapped: true,
      announcement: `Period set to ${formatMonthShort(currentTo)} to ${formatMonthShort(nextFrom)}`,
    }
  }

  const normalized = normalizeDateRangeForBounds(nextFrom, currentTo, sorted)
  return {
    nextState: { ...state, ...normalized },
    swapped: false,
    announcement: "",
  }
}

/**
 * Applies a To-month select change. If `nextTo` is earlier than current effective `From`,
 * swaps the two endpoints automatically and returns a polite aria-live announcement.
 */
export function applyToMonthChange(
  state: MapFilterState,
  nextTo: string,
  availableMonths: readonly string[]
): { nextState: MapFilterState; swapped: boolean; announcement: string } {
  const sorted = Array.from(
    new Set(availableMonths.filter((m) => parseYearMonth(m) !== null))
  ).sort()
  const earliest = sorted[0] ?? ""
  const currentFrom = state.fromDate.trim() || earliest

  if (nextTo && currentFrom && nextTo < currentFrom) {
    const normalized = normalizeDateRangeForBounds(nextTo, currentFrom, sorted)
    return {
      nextState: { ...state, ...normalized },
      swapped: true,
      announcement: `Period set to ${formatMonthShort(nextTo)} to ${formatMonthShort(currentFrom)}`,
    }
  }

  const normalized = normalizeDateRangeForBounds(currentFrom, nextTo, sorted)
  return {
    nextState: { ...state, ...normalized },
    swapped: false,
    announcement: "",
  }
}

/**
 * Applies an explicit date range (from combobox Only/From/Up-to, presets, or chip clear)
 * through the same normalization rules used by Row 2 From/To selects.
 */
export function applyDateRangeSelection(
  state: MapFilterState,
  from: string,
  to: string,
  availableMonths: readonly string[]
): MapFilterState {
  if (!from.trim() && !to.trim()) {
    return { ...state, fromDate: "", toDate: "" }
  }
  const normalized = normalizeDateRangeForBounds(from, to, availableMonths)
  if (normalized.fromDate && normalized.toDate && normalized.fromDate > normalized.toDate) {
    return {
      ...state,
      fromDate: normalized.toDate,
      toDate: normalized.fromDate,
    }
  }
  return { ...state, ...normalized }
}

export function clearMapFilterState(): MapFilterState {
  return createDefaultMapFilterState()
}

export function hasActiveMapFilters(
  state: MapFilterState,
  availableMonths: readonly string[]
): boolean {
  const sorted = Array.from(
    new Set(availableMonths.filter((m) => parseYearMonth(m) !== null))
  ).sort()
  const defaultFrom = sorted[0] ?? null
  const defaultTo = sorted[sorted.length - 1] ?? null
  return (
    state.selectedState !== "ALL" ||
    state.searchQuery.trim().length > 0 ||
    formatDateRangeChipText(
      state.fromDate,
      state.toDate,
      defaultFrom,
      defaultTo
    ) !== null
  )
}

/**
 * Builds relative time-window presets from the real sorted API months list.
 */
export function buildMonthPresets(
  availableMonths: readonly string[]
): MonthPresetSuggestion[] {
  if (availableMonths.length === 0) return []
  const sorted = [...availableMonths].sort()
  const earliest = sorted[0]
  const latest = sorted[sorted.length - 1]
  const n = sorted.length

  const presets: MonthPresetSuggestion[] = [
    {
      id: "preset-latest",
      kind: "month-preset",
      group: "months",
      presetId: "latest",
      label: "Latest month",
      secondaryLabel: formatMonthShort(latest),
      from: latest,
      to: latest,
    },
  ]

  if (n >= 2) {
    const start3 = sorted[Math.max(0, n - 3)]
    presets.push({
      id: "preset-last-3",
      kind: "month-preset",
      group: "months",
      presetId: "last-3",
      label: "Last 3 months",
      secondaryLabel: `${formatMonthShort(start3)} – ${formatMonthShort(latest)}`,
      from: start3,
      to: latest,
    })
  }

  if (n >= 4) {
    const start6 = sorted[Math.max(0, n - 6)]
    presets.push({
      id: "preset-last-6",
      kind: "month-preset",
      group: "months",
      presetId: "last-6",
      label: "Last 6 months",
      secondaryLabel: `${formatMonthShort(start6)} – ${formatMonthShort(latest)}`,
      from: start6,
      to: latest,
    })
  }

  if (n >= 7) {
    const start12 = sorted[Math.max(0, n - 12)]
    presets.push({
      id: "preset-last-12",
      kind: "month-preset",
      group: "months",
      presetId: "last-12",
      label: "Last 12 months",
      secondaryLabel: `${formatMonthShort(start12)} – ${formatMonthShort(latest)}`,
      from: start12,
      to: latest,
    })
  }

  presets.push({
    id: "preset-all",
    kind: "month-preset",
    group: "months",
    presetId: "all",
    label: "All months",
    secondaryLabel:
      earliest === latest
        ? formatMonthShort(latest)
        : `${formatMonthShort(earliest)} – ${formatMonthShort(latest)}`,
    from: "",
    to: "",
  })

  return presets
}

function matchMonthNumbers(token: string): number[] {
  const clean = token.trim().toLowerCase()
  if (clean.length < 3) return []
  const matches: number[] = []
  for (let i = 0; i < 12; i += 1) {
    const longName = MONTH_LONG_NAMES[i]
    const aliases = MONTH_ALIASES[i]
    if (
      aliases.includes(clean) ||
      longName.startsWith(clean)
    ) {
      matches.push(i + 1)
    }
  }
  return matches
}

/**
 * Matches available API months ("YYYY-MM") against flexible user input:
 * - short or full month names ("sep", "sept", "september")
 * - month + year ("sep 2026", "september 2026", "2026 sep")
 * - ISO yyyy-mm ("2026-09", "2026-9") or year-only ("2026")
 * - mm/yyyy ("09/2026", "9/2026")
 * Returns up to `maxMonths` most recent matching months from `availableMonths`.
 */
export function matchAvailableMonths(
  query: string,
  availableMonths: readonly string[],
  maxMonths: number = 4
): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ")
  if (!q || availableMonths.length === 0) return []

  // Sort most recent first so limited results favor current months
  const descending = [...availableMonths].sort((a, b) => b.localeCompare(a))

  const parsedEntries = descending
    .map((ym) => {
      const p = parseYearMonth(ym)
      return p ? { ym, ...p } : null
    })
    .filter((item): item is { ym: string; year: number; month: number } => item !== null)

  let matched: string[] = []

  // 1. ISO yyyy-mm or yyyy-m (e.g. "2026-09", "2026-9")
  const isoMatch = /^(\d{4})[-/](\d{1,2})$/.exec(q)
  if (isoMatch) {
    const year = Number(isoMatch[1])
    const month = Number(isoMatch[2])
    if (month >= 1 && month <= 12) {
      matched = parsedEntries
        .filter((e) => e.year === year && e.month === month)
        .map((e) => e.ym)
    }
    return matched.slice(0, maxMonths)
  }

  // 2. mm/yyyy or m/yyyy or mm-yyyy (e.g. "09/2026", "9/2026")
  const slashMatch = /^(\d{1,2})[/-](\d{4})$/.exec(q)
  if (slashMatch) {
    const month = Number(slashMatch[1])
    const year = Number(slashMatch[2])
    if (month >= 1 && month <= 12) {
      matched = parsedEntries
        .filter((e) => e.year === year && e.month === month)
        .map((e) => e.ym)
    }
    return matched.slice(0, maxMonths)
  }

  // 3. Year-only "2026" or "2026-"
  const yearOnlyMatch = /^(\d{4})-?$/.exec(q)
  if (yearOnlyMatch) {
    const year = Number(yearOnlyMatch[1])
    matched = parsedEntries.filter((e) => e.year === year).map((e) => e.ym)
    return matched.slice(0, maxMonths)
  }

  // 4. Month name + optional 4-digit year in either order ("sep 2026", "2026 sep")
  const tokens = q.split(/[\s,]+/).filter(Boolean)
  if (tokens.length === 1) {
    const monthNums = matchMonthNumbers(tokens[0])
    if (monthNums.length > 0) {
      matched = parsedEntries
        .filter((e) => monthNums.includes(e.month))
        .map((e) => e.ym)
    }
  } else if (tokens.length === 2) {
    const yearFirst = /^\d{4}$/.test(tokens[0])
    const yearSecond = /^\d{4}$/.test(tokens[1])
    if (yearSecond && !yearFirst) {
      const year = Number(tokens[1])
      const monthNums = matchMonthNumbers(tokens[0])
      matched = parsedEntries
        .filter((e) => e.year === year && monthNums.includes(e.month))
        .map((e) => e.ym)
    } else if (yearFirst && !yearSecond) {
      const year = Number(tokens[0])
      const monthNums = matchMonthNumbers(tokens[1])
      matched = parsedEntries
        .filter((e) => e.year === year && monthNums.includes(e.month))
        .map((e) => e.ym)
    }
  }

  return matched.slice(0, maxMonths)
}

/**
 * Builds grouped combobox suggestions for the map search input.
 * - Empty query: "Months" presets + top 5 "Districts".
 * - Non-empty query: up to 3 "States", up to 5 "Districts", up to 4 "Months"
 *   (each matched month offers Only / From / Up to window actions).
 */
export function buildMapSearchSuggestions(params: {
  query: string
  districts: readonly SearchDistrictInput[]
  availableMonths: readonly string[]
  currentFromDate?: string
  currentToDate?: string
}): MapSearchResults {
  const {
    query,
    districts,
    availableMonths,
    currentFromDate = "",
    currentToDate = "",
  } = params

  const q = query.trim().toLowerCase()
  const groups: MapSearchGroup[] = []

  const sortedDistricts = [...districts].sort((a, b) => {
    if (b.postings !== a.postings) return b.postings - a.postings
    return a.name.localeCompare(b.name, "en")
  })

  if (!q) {
    const presets = buildMonthPresets(availableMonths)
    if (presets.length > 0) {
      groups.push({
        key: "months",
        heading: "Months",
        items: presets,
      })
    }

    const topDistricts: DistrictSuggestion[] = sortedDistricts.slice(0, 5).map((d) => ({
      id: `district-${d.districtId}`,
      kind: "district",
      group: "districts",
      district: d,
      label: `${d.name}, ${d.state}`,
      secondaryLabel: `${d.postings.toLocaleString("en-IN")} postings`,
    }))
    if (topDistricts.length > 0) {
      groups.push({
        key: "districts",
        heading: "Districts",
        items: topDistricts,
      })
    }

    return {
      groups,
      flatItems: groups.flatMap((g) => g.items),
    }
  }

  // 1. States (up to 3)
  const stateMap = new Map<string, { districtCount: number; totalPostings: number }>()
  for (const d of districts) {
    const prev = stateMap.get(d.state) ?? { districtCount: 0, totalPostings: 0 }
    prev.districtCount += 1
    prev.totalPostings += d.postings
    stateMap.set(d.state, prev)
  }

  const matchedStates: StateSuggestion[] = Array.from(stateMap.entries())
    .filter(([state]) => state.toLowerCase().includes(q))
    .sort(([a, infoA], [b, infoB]) => {
      const aStarts = a.toLowerCase().startsWith(q) ? 0 : 1
      const bStarts = b.toLowerCase().startsWith(q) ? 0 : 1
      if (aStarts !== bStarts) return aStarts - bStarts
      if (infoB.totalPostings !== infoA.totalPostings) {
        return infoB.totalPostings - infoA.totalPostings
      }
      return a.localeCompare(b, "en")
    })
    .slice(0, 3)
    .map(([state, info]) => ({
      id: `state-${state.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "state",
      group: "states",
      state,
      districtCount: info.districtCount,
      totalPostings: info.totalPostings,
      label: state,
      secondaryLabel: `${info.districtCount} ${
        info.districtCount === 1 ? "district" : "districts"
      } · Filter state`,
    }))

  if (matchedStates.length > 0) {
    groups.push({
      key: "states",
      heading: "States",
      items: matchedStates,
    })
  }

  // 2. Districts (up to 5)
  const matchedDistricts: DistrictSuggestion[] = sortedDistricts
    .filter((d) => {
      const nameLower = d.name.toLowerCase()
      const combined = `${nameLower}, ${d.state.toLowerCase()}`
      return nameLower.includes(q) || combined.includes(q)
    })
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1
      if (aStarts !== bStarts) return aStarts - bStarts
      if (b.postings !== a.postings) return b.postings - a.postings
      return a.name.localeCompare(b.name, "en")
    })
    .slice(0, 5)
    .map((d) => ({
      id: `district-${d.districtId}`,
      kind: "district",
      group: "districts",
      district: d,
      label: `${d.name}, ${d.state}`,
      secondaryLabel: `${d.postings.toLocaleString("en-IN")} postings · Highlight`,
    }))

  if (matchedDistricts.length > 0) {
    groups.push({
      key: "districts",
      heading: "Districts",
      items: matchedDistricts,
    })
  }

  // 3. Months (up to 4 matched months, each with Only / From / Up to actions)
  const matchedMonths = matchAvailableMonths(q, availableMonths, 4)
  if (matchedMonths.length > 0) {
    const monthActions: MonthActionSuggestion[] = []
    for (const ym of matchedMonths) {
      const formatted = formatMonthShort(ym)
      const keepTo =
        currentToDate && currentToDate >= ym ? currentToDate : ""
      const keepFrom =
        currentFromDate && currentFromDate <= ym ? currentFromDate : ""

      monthActions.push(
        {
          id: `month-${ym}-only`,
          kind: "month-action",
          group: "months",
          action: "only",
          month: ym,
          label: `Only ${formatted}`,
          secondaryLabel: ym,
          from: ym,
          to: ym,
        },
        {
          id: `month-${ym}-from`,
          kind: "month-action",
          group: "months",
          action: "from",
          month: ym,
          label: `From ${formatted}`,
          secondaryLabel: keepTo ? `From ${ym} to ${keepTo}` : `From ${ym} onward`,
          from: ym,
          to: keepTo,
        },
        {
          id: `month-${ym}-to`,
          kind: "month-action",
          group: "months",
          action: "to",
          month: ym,
          label: `Up to ${formatted}`,
          secondaryLabel: keepFrom ? `From ${keepFrom} to ${ym}` : `Up to ${ym}`,
          from: keepFrom,
          to: ym,
        }
      )
    }

    groups.push({
      key: "months",
      heading: "Months",
      items: monthActions,
    })
  }

  return {
    groups,
    flatItems: groups.flatMap((g) => g.items),
  }
}
