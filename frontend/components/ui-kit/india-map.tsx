"use client"

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { geoGraticule, geoPath } from "d3-geo"
import { Minus, Plus, RotateCcw } from "lucide-react"
import indiaStatesTopology from "@/lib/geo/india-states.topo.json"
import {
  findDistrictCentroid,
  resolveTopoStateName,
} from "@/lib/geo/district-centroids"
import {
  clampTransform,
  computeDotRadius,
  computeDotsFitTransform,
  computeDrawnDotRadius,
  computeFitBoundsForPanel,
  computeFocusStates,
  computeGraticuleLabels,
  computeLegendTicks,
  computePanelDotsPadding,
  computePanelStatePadding,
  computeScaleBar,
  computeViewFit,
  extractIndiaStateMeshes,
  extractIndiaStates,
  getBorderStrokeWidths,
  getGraticuleStep,
  IDENTITY_TRANSFORM,
  isFiniteTransform,
  isLowSampleDistrictDot,
  MAP_DEFAULT_MIN_RADIUS,
  MAP_LOW_SAMPLE_MIN_RADIUS,
  MAP_MAX_ZOOM,
  MAP_MIN_HIT_RADIUS,
  MAP_MIN_ZOOM,
  panToKeepPointVisible,
  preserveManualCameraOnResize,
  selectVisibleLabels,
  shouldHandleWheelZoom,
  sortDistrictsForDraw,
  zoomAroundPoint,
  type IndiaStateCollection,
  type LabelCandidate,
  type MapBounds,
  type MapTransform,
} from "@/lib/geo/india-map-logic"
import {
  clientDeltaToUser,
  clientToUser,
  hitTestDot,
  INITIAL_MAP_POINTER_STATE,
  reduceMapPointer,
  type MapPointerState,
  type SvgViewportMetrics,
} from "@/lib/geo/map-gesture"
import { GeographicMapFilterBar } from "./geographic-filter-bar"
import { buildGeographicMapSummary, formatInteger } from "@/lib/findings"
import { usePrefersReducedMotion } from "./motion-hooks"
import type { DistrictDemandItem } from "@/lib/demand-api"
import type { MultiLineString } from "geojson"

const DEFAULT_SVG_WIDTH = 640
const DEFAULT_SVG_HEIGHT = 680
const NATIONAL_PADDING = 18

type CameraMode = "fitted" | "manual"

type FittedCameraIntent =
  | { type: "national" }
  | { type: "state"; state: string }
  | { type: "district"; item: Pick<DistrictDemandItem, "districtId" | "name" | "state"> }
  | { type: "search" }

interface ParsedGeoLayer {
  statesCollection: IndiaStateCollection
  meshes: {
    interior: MultiLineString
    exterior: MultiLineString
  }
}

// Module-level cache so dynamically imported 0.3km detail geometry loads at most once
let cachedDetailGeoLayer: ParsedGeoLayer | null = null

interface DebugGestureEntry {
  seq: number
  eventType: string
  client: string
  user: string
  camera: string
  hit: string
}

export interface IndiaMapProps {
  /** Filtered districts currently shown on the map and in the ranked list */
  districts: DistrictDemandItem[]
  /** Full unfiltered districts catalog (used for combobox suggestions & focus-state matching) */
  allDistricts?: DistrictDemandItem[]
  /** Backend state names that have at least one monitored district in current scope */
  monitoredStates?: string[]
  /** Global max postings across all districts for consistent scale */
  maxPostings?: number
  /** Current state filter ("ALL" or backend state name) */
  selectedState?: string
  /** Callback when a state is selected/cleared via select, chip, combobox, or clicking a state shape */
  onSelectState?: (state: string) => void
  /** Current search query controlled by the parent page */
  searchQuery?: string
  /** Callback when the map toolbar search input changes */
  onSearchChange?: (query: string) => void
  /** Available YYYY-MM months derived from API data bounds */
  availableMonths?: string[]
  /** Whether months catalog is currently loading */
  monthsLoading?: boolean
  /** Active YYYY-MM start date filter */
  fromDate?: string
  /** Active YYYY-MM end date filter */
  toDate?: string
  /** Default full API start month (YYYY-MM) */
  defaultFromDate?: string | null
  /** Default full API end month (YYYY-MM) */
  defaultToDate?: string | null
  /** Callback when date range changes from selects, combobox, or chip clear */
  onChangeDateRange?: (from: string, to: string) => void
  /** Callback when user picks From select directly */
  onFromMonthChange?: (from: string) => void
  /** Callback when user picks To select directly */
  onToMonthChange?: (to: string) => void
  /** Callback for resetting State, date period, and search text without resetting zoom camera */
  onClearFilters?: () => void
  /** Polite announcement message when From/To auto-swaps */
  filterAnnouncement?: string
  /** Callback when a district suggestion is chosen (highlight + scroll without drawer) */
  onFocusDistrictFromSearch?: (district: DistrictDemandItem) => void
  /** Currently active (hovered, focused, or selected) district ID */
  activeDistrictId?: number | null
  /** Currently open drawer district ID */
  selectedDistrictId?: number | null
  /** Callback when hovered/focused district changes */
  onHoverDistrict?: (districtId: number | null) => void
  /** Callback when a district dot is activated via tap, click, or keyboard */
  onSelectDistrict: (district: DistrictDemandItem) => void
  /** Total postings across current filtered scope for aria-label share calculation */
  totalPostingsInScope: number
  /** Skip-link target ID for the ranked list */
  rankedListId?: string
  /** Render internal filter bar above map (true by default for standalone usage; false when rendered in parent section) */
  showFilterBar?: boolean
  /** Imperative request from an external filter bar to frame/focus a specific district */
  focusDistrictRequest?: {
    district: DistrictDemandItem
    action: "frame" | "focus-dot"
    seq: number
  } | null
  className?: string
}

interface PlottedDistrict extends DistrictDemandItem {
  lon: number
  lat: number
  cx: number
  cy: number
  radius: number
  lowSample: boolean
  sharePct: number
}

function toSafeTransform(t: MapTransform | null | undefined): MapTransform {
  return isFiniteTransform(t) ? t : IDENTITY_TRANSFORM
}

export function IndiaMap({
  districts,
  allDistricts,
  monitoredStates = [],
  maxPostings: maxPostingsProp,
  selectedState = "ALL",
  onSelectState,
  searchQuery = "",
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
  filterAnnouncement: filterAnnouncementProp = "",
  onFocusDistrictFromSearch,
  activeDistrictId = null,
  selectedDistrictId = null,
  onHoverDistrict,
  onSelectDistrict,
  totalPostingsInScope,
  rankedListId = "ranked-district-list",
  showFilterBar = true,
  focusDistrictRequest = null,
  className = "",
}: IndiaMapProps) {
  const reducedMotion = usePrefersReducedMotion()
  const titleId = useId()
  const summaryId = useId()
  const kbdHelpId = useId()
  const clipId = useId()

  const mapCanvasRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dotRefs = useRef<Map<number, SVGGElement>>(new Map())
  const pointerStateRef = useRef<MapPointerState>(INITIAL_MAP_POINTER_STATE)
  const wheelHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverRafRef = useRef<number | null>(null)
  const latestHoverCoordsRef = useRef<{ clientX: number; clientY: number } | null>(
    null
  )
  const pendingDistrictFrameRef = useRef<DistrictDemandItem | null>(null)
  const detailLoadAttemptedRef = useRef(false)
  const renderedTransformRef = useRef<MapTransform>(IDENTITY_TRANSFORM)
  const transformRef = useRef<MapTransform>(IDENTITY_TRANSFORM)
  const cameraModeRef = useRef<CameraMode>("fitted")
  const fittedIntentRef = useRef<FittedCameraIntent>({ type: "national" })
  const lastInteractionKeyboardRef = useRef(false)
  const debugSeqRef = useRef(0)

  const [panelSize, setPanelSize] = useState<{ width: number; height: number }>({
    width: DEFAULT_SVG_WIDTH,
    height: DEFAULT_SVG_HEIGHT,
  })
  const svgWidth =
    Number.isFinite(panelSize.width) && panelSize.width > 0
      ? panelSize.width
      : DEFAULT_SVG_WIDTH
  const svgHeight =
    Number.isFinite(panelSize.height) && panelSize.height > 0
      ? panelSize.height
      : DEFAULT_SVG_HEIGHT

  const [isOverDot, setIsOverDot] = useState(false)
  const [entryAnimDone, setEntryAnimDone] = useState(false)

  // Dev-only debug overlay (?mapdebug=1 and NODE_ENV !== "production")
  const [debugEnabled, setDebugEnabled] = useState(false)
  const [debugLogs, setDebugLogs] = useState<DebugGestureEntry[]>([])

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.get("mapdebug") === "1") {
        setDebugEnabled(true)
      }
    } catch {
      // Ignore if window location is unavailable
    }
  }, [])

  const recordDebugEvent = useCallback(
    (
      eventType: string,
      clientX: number,
      clientY: number,
      userX: number,
      userY: number,
      cam: MapTransform,
      hit: string
    ) => {
      if (process.env.NODE_ENV === "production" || !debugEnabled) return
      debugSeqRef.current += 1
      const entry: DebugGestureEntry = {
        seq: debugSeqRef.current,
        eventType,
        client: `${Math.round(clientX)},${Math.round(clientY)}`,
        user: `${userX.toFixed(1)},${userY.toFixed(1)}`,
        camera: `k=${cam.k.toFixed(2)} ${Math.round(cam.x)},${Math.round(cam.y)}`,
        hit,
      }
      setDebugLogs((prev) => [entry, ...prev].slice(0, 12))
    },
    [debugEnabled]
  )

  // Finish one-time opacity entry fade after <= 700 ms so subsequent updates stay static
  useEffect(() => {
    if (reducedMotion) {
      setEntryAnimDone(true)
      return
    }
    const timer = setTimeout(() => setEntryAnimDone(true), 700)
    return () => clearTimeout(timer)
  }, [reducedMotion])

  // Track keyboard vs pointer modality so click-focus never shifts a dot or pans on mouse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab" || e.key === "Shift") {
        lastInteractionKeyboardRef.current = true
      }
    }
    const onPointerDown = () => {
      lastInteractionKeyboardRef.current = false
    }
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("pointerdown", onPointerDown, true)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("pointerdown", onPointerDown, true)
    }
  }, [])

  // Extract coarse states & separate interior/exterior meshes once from bundled TopoJSON
  const { statesCollection, meshes } = useMemo<ParsedGeoLayer>(
    () => ({
      statesCollection: extractIndiaStates(indiaStatesTopology),
      meshes: extractIndiaStateMeshes(indiaStatesTopology),
    }),
    []
  )

  // Single national Mercator projection calibrated to current panel aspect/size
  const nationalFit = useMemo(
    () =>
      computeViewFit(
        statesCollection,
        "ALL",
        svgWidth,
        svgHeight,
        NATIONAL_PADDING
      ),
    [statesCollection, svgWidth, svgHeight]
  )

  const pathGenerator = useMemo(
    () => geoPath(nationalFit.projection),
    [nationalFit.projection]
  )

  const indiaBounds = useMemo<MapBounds>(
    () => pathGenerator.bounds(statesCollection) as MapBounds,
    [pathGenerator, statesCollection]
  )

  // Reverse lookup from TopoJSON ST_NM -> backend state name
  const monitoredTopoToBackend = useMemo(() => {
    const map = new Map<string, string>()
    for (const backendSt of monitoredStates) {
      if (!backendSt) continue
      const topoName = resolveTopoStateName(backendSt) ?? backendSt
      map.set(topoName.toLowerCase(), backendSt)
    }
    return map
  }, [monitoredStates])

  // Focus states = State filter UNION search-matched states (when <= 3 states)
  const suggestionDistricts = allDistricts ?? districts
  const focusStates = useMemo(
    () => computeFocusStates(selectedState, searchQuery, suggestionDistricts),
    [selectedState, searchQuery, suggestionDistricts]
  )

  const focusTopoNames = useMemo(() => {
    const set = new Set<string>()
    for (const st of focusStates) {
      if (!st) continue
      const resolved = resolveTopoStateName(st) ?? st
      set.add(resolved.toLowerCase())
    }
    return set
  }, [focusStates])

  // Precompute coarse state paths, centroids, and bounds in national SVG coordinates
  const coarseStateGeometries = useMemo(
    () =>
      statesCollection.features.map((feat) => {
        const stName = feat.properties.ST_NM
        const backendName =
          monitoredTopoToBackend.get(stName.toLowerCase()) ?? null
        const bounds = pathGenerator.bounds(feat) as MapBounds
        const centroid = pathGenerator.centroid(feat) as [number, number]
        return {
          name: stName,
          backendName,
          isMonitored: backendName !== null,
          d: pathGenerator(feat) ?? "",
          bounds,
          centroid,
        }
      }),
    [statesCollection, pathGenerator, monitoredTopoToBackend]
  )

  const coarseBorderPaths = useMemo(
    () => ({
      interior: pathGenerator(meshes.interior) ?? "",
      exterior: pathGenerator(meshes.exterior) ?? "",
    }),
    [pathGenerator, meshes]
  )

  // Match filtered districts to static centroids in national coordinates, sorted descending
  const { plottedDescending, unmatchedCount, lowSampleCount, stateCount } =
    useMemo(() => {
      const sorted = sortDistrictsForDraw(districts)
      const effectiveMax =
        maxPostingsProp && maxPostingsProp > 0
          ? maxPostingsProp
          : sorted.length > 0
          ? Math.max(...sorted.map((d) => d.postings), 1)
          : 1

      const plotted: PlottedDistrict[] = []
      let unmatched = 0
      let lowCount = 0
      const statesSet = new Set<string>()

      for (const item of sorted) {
        const centroid = findDistrictCentroid(item.name, item.state)
        if (!centroid) {
          unmatched++
          continue
        }
        const projected = nationalFit.projection([centroid.lon, centroid.lat])
        if (
          !projected ||
          !Number.isFinite(projected[0]) ||
          !Number.isFinite(projected[1])
        ) {
          unmatched++
          continue
        }
        const low = isLowSampleDistrictDot(item.postings)
        if (low) lowCount++
        statesSet.add(item.state)

        const radius = computeDrawnDotRadius(item.postings, effectiveMax)
        const sharePct =
          totalPostingsInScope > 0
            ? (item.postings / totalPostingsInScope) * 100
            : 0

        plotted.push({
          ...item,
          lon: centroid.lon,
          lat: centroid.lat,
          cx: projected[0],
          cy: projected[1],
          radius,
          lowSample: low,
          sharePct,
        })
      }

      return {
        plottedDescending: plotted,
        unmatchedCount: unmatched,
        lowSampleCount: lowCount,
        stateCount: statesSet.size,
      }
    }, [districts, maxPostingsProp, nationalFit.projection, totalPostingsInScope])

  const plottedById = useMemo(() => {
    const map = new Map<number, PlottedDistrict>()
    for (const d of plottedDescending) map.set(d.districtId, d)
    return map
  }, [plottedDescending])

  // Compute state-level target transform (shared helper for State filter & Reset)
  const getStateOrNationalTransform = useCallback(
    (stateFilter: string): MapTransform => {
      if (!stateFilter || stateFilter === "ALL") {
        return IDENTITY_TRANSFORM
      }
      const targetTopo = (
        resolveTopoStateName(stateFilter) ?? stateFilter
      ).toLowerCase()
      const matched = coarseStateGeometries.find(
        (s) => s.name.toLowerCase() === targetTopo
      )
      if (!matched) return IDENTITY_TRANSFORM
      return toSafeTransform(
        computeFitBoundsForPanel(
          matched.bounds,
          svgWidth,
          svgHeight,
          computePanelStatePadding(svgWidth, svgHeight),
          indiaBounds
        )
      )
    },
    [coarseStateGeometries, indiaBounds, svgWidth, svgHeight]
  )

  const getSingleDistrictTransform = useCallback(
    (item: Pick<DistrictDemandItem, "name" | "state">): MapTransform | null => {
      const centroid = findDistrictCentroid(item.name, item.state)
      if (!centroid) return null
      const pt = nationalFit.projection([centroid.lon, centroid.lat])
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
        return null
      }
      return toSafeTransform(
        computeDotsFitTransform(
          [{ cx: pt[0], cy: pt[1] }],
          svgWidth,
          svgHeight,
          computePanelDotsPadding(svgWidth, svgHeight),
          indiaBounds,
          nationalFit.projection
        )
      )
    },
    [nationalFit.projection, indiaBounds, svgWidth, svgHeight]
  )

  const getDotsSubsetTransform = useCallback(
    (): MapTransform => {
      if (plottedDescending.length === 0) return IDENTITY_TRANSFORM
      return toSafeTransform(
        computeDotsFitTransform(
          plottedDescending,
          svgWidth,
          svgHeight,
          computePanelDotsPadding(svgWidth, svgHeight),
          indiaBounds,
          nationalFit.projection
        )
      )
    },
    [plottedDescending, svgWidth, svgHeight, indiaBounds, nationalFit.projection]
  )

  // Initial transform works synchronously for SSR & direct filtered renders
  const initialTransform = useMemo<MapTransform>(() => {
    if (searchQuery.trim().length > 0 && plottedDescending.length > 0) {
      fittedIntentRef.current = { type: "search" }
      return toSafeTransform(
        computeDotsFitTransform(
          plottedDescending,
          svgWidth,
          svgHeight,
          computePanelDotsPadding(svgWidth, svgHeight),
          indiaBounds,
          nationalFit.projection
        )
      )
    }
    if (selectedState && selectedState !== "ALL") {
      fittedIntentRef.current = { type: "state", state: selectedState }
      return getStateOrNationalTransform(selectedState)
    }
    fittedIntentRef.current = { type: "national" }
    return IDENTITY_TRANSFORM
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [transform, setTransformState] = useState<MapTransform>(initialTransform)
  const [renderedTransform, setRenderedTransform] =
    useState<MapTransform>(initialTransform)
  const [animateTransform, setAnimateTransform] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [hoveredStateTopoName, setHoveredStateTopoName] = useState<string | null>(
    null
  )
  const [showWheelHint, setShowWheelHint] = useState(false)

  // Detailed 0.3km boundary layer (lazy imported when k >= 3 or any focus state exists)
  const [detailLayer, setDetailLayer] = useState<ParsedGeoLayer | null>(
    () => cachedDetailGeoLayer
  )
  const [showDetailLayer, setShowDetailLayer] = useState<boolean>(
    () => cachedDetailGeoLayer !== null
  )

  renderedTransformRef.current = renderedTransform
  transformRef.current = transform

  const commitTransform = useCallback(
    (
      nextOrUpdater: MapTransform | ((prev: MapTransform) => MapTransform),
      animate: boolean
    ) => {
      setAnimateTransform(animate)
      setTransformState((prev) => {
        const candidate =
          typeof nextOrUpdater === "function"
            ? nextOrUpdater(prev)
            : nextOrUpdater
        return toSafeTransform(candidate)
      })
    },
    []
  )

  // rAF cubic-out tween on SVG user-unit {k, x, y} camera transform
  useEffect(() => {
    const target = toSafeTransform(transform)
    const start = toSafeTransform(renderedTransformRef.current)
    const alreadyThere =
      Math.abs(target.k - start.k) < 0.0005 &&
      Math.abs(target.x - start.x) < 0.1 &&
      Math.abs(target.y - start.y) < 0.1

    if (!animateTransform || reducedMotion || alreadyThere) {
      setRenderedTransform(target)
      return
    }

    let rafId = 0
    const durationMs = 320
    const t0 = performance.now()

    const step = (now: number) => {
      const elapsed = Math.min(1, (now - t0) / durationMs)
      const eased = 1 - Math.pow(1 - elapsed, 3)
      const next: MapTransform = {
        k: start.k + (target.k - start.k) * eased,
        x: start.x + (target.x - start.x) * eased,
        y: start.y + (target.y - start.y) * eased,
      }
      setRenderedTransform(toSafeTransform(next))
      if (elapsed < 1) {
        rafId = requestAnimationFrame(step)
      }
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [transform, animateTransform, reducedMotion])

  // Lazy-import detailed 0.3km TopoJSON when k >= 3 or any focus state exists
  useEffect(() => {
    const needsDetail = transform.k >= 3 || focusTopoNames.size > 0
    if (!needsDetail || detailLayer || detailLoadAttemptedRef.current) return
    detailLoadAttemptedRef.current = true
    let cancelled = false

    import("@/lib/geo/india-states-detail.topo.json")
      .then((mod) => {
        if (cancelled) return
        const topo = mod.default ?? mod
        const parsed: ParsedGeoLayer = {
          statesCollection: extractIndiaStates(topo),
          meshes: extractIndiaStateMeshes(topo),
        }
        cachedDetailGeoLayer = parsed
        setDetailLayer(parsed)
      })
      .catch(() => {
        // Keep rendering the coarse layer silently on load failure
      })

    return () => {
      cancelled = true
    }
  }, [transform.k, focusTopoNames.size, detailLayer])

  // Trigger smooth 150ms opacity fade once detail layer mounts
  useEffect(() => {
    if (!detailLayer) return
    if (reducedMotion) {
      setShowDetailLayer(true)
      return
    }
    const raf = requestAnimationFrame(() => setShowDetailLayer(true))
    return () => cancelAnimationFrame(raf)
  }, [detailLayer, reducedMotion])

  const detailStateGeometries = useMemo(() => {
    if (!detailLayer) return null
    return detailLayer.statesCollection.features.map((feat) => {
      const stName = feat.properties.ST_NM
      const backendName =
        monitoredTopoToBackend.get(stName.toLowerCase()) ?? null
      return {
        name: stName,
        backendName,
        isMonitored: backendName !== null,
        d: pathGenerator(feat) ?? "",
      }
    })
  }, [detailLayer, pathGenerator, monitoredTopoToBackend])

  const detailBorderPaths = useMemo(() => {
    if (!detailLayer) return null
    return {
      interior: pathGenerator(detailLayer.meshes.interior) ?? "",
      exterior: pathGenerator(detailLayer.meshes.exterior) ?? "",
    }
  }, [detailLayer, pathGenerator])

  // Adaptive graticule, zoom-scaled border widths & cartographic scale bar
  const safeRenderedTransform = toSafeTransform(renderedTransform)
  const graticuleStep = getGraticuleStep(safeRenderedTransform.k)
  const borderWidths = getBorderStrokeWidths(safeRenderedTransform.k)

  const graticulePath = useMemo(() => {
    const graticule = geoGraticule()
      .extent([
        [64, 4],
        [102, 40],
      ])
      .step([graticuleStep, graticuleStep])
    return pathGenerator(graticule()) ?? ""
  }, [pathGenerator, graticuleStep])

  const graticuleLabels = useMemo(
    () =>
      computeGraticuleLabels(
        nationalFit.projection,
        safeRenderedTransform,
        graticuleStep,
        svgWidth,
        svgHeight
      ),
    [nationalFit.projection, safeRenderedTransform, graticuleStep, svgWidth, svgHeight]
  )

  const scaleBar = useMemo(
    () =>
      computeScaleBar(
        nationalFit.projection,
        safeRenderedTransform,
        svgWidth,
        svgHeight
      ),
    [nationalFit.projection, safeRenderedTransform, svgWidth, svgHeight]
  )

  // Track rendered container dimensions via debounced (~100ms) ResizeObserver
  useEffect(() => {
    const el = mapCanvasRef.current
    if (!el) return

    const commitMeasuredSize = (rawW: number, rawH: number) => {
      const nextW = Math.round(rawW)
      const nextH = Math.round(rawH)
      if (!Number.isFinite(nextW) || !Number.isFinite(nextH) || nextW <= 0 || nextH <= 0) {
        return
      }
      setPanelSize((prev) =>
        Math.abs(prev.width - nextW) < 2 && Math.abs(prev.height - nextH) < 2
          ? prev
          : { width: nextW, height: nextH }
      )
    }

    const rect = el.getBoundingClientRect()
    commitMeasuredSize(rect.width, rect.height)

    if (typeof ResizeObserver === "undefined") return

    let timer: ReturnType<typeof setTimeout> | null = null
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (!entry) return
      const { width, height } = entry.contentRect
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        commitMeasuredSize(width, height)
      }, 100)
    })
    observer.observe(el)

    return () => {
      if (timer) clearTimeout(timer)
      observer.disconnect()
    }
  }, [])

  // Helper computing the camera transform for the active fitted intent at current (svgWidth, svgHeight)
  const computeFittedTransformForIntent = useCallback(
    (intent: FittedCameraIntent): MapTransform => {
      switch (intent.type) {
        case "state":
          return getStateOrNationalTransform(intent.state)
        case "district":
          return getSingleDistrictTransform(intent.item) ?? IDENTITY_TRANSFORM
        case "search":
          return getDotsSubsetTransform()
        case "national":
        default:
          return IDENTITY_TRANSFORM
      }
    },
    [getStateOrNationalTransform, getSingleDistrictTransform, getDotsSubsetTransform]
  )

  // Re-fit or preserve manual viewport centre/scale whenever rendered panel dimensions change
  const lastLayoutRef = useRef<{
    width: number
    height: number
    projection: typeof nationalFit.projection
  }>({
    width: svgWidth,
    height: svgHeight,
    projection: nationalFit.projection,
  })

  useEffect(() => {
    const prev = lastLayoutRef.current
    if (prev.width === svgWidth && prev.height === svgHeight) return
    lastLayoutRef.current = {
      width: svgWidth,
      height: svgHeight,
      projection: nationalFit.projection,
    }

    if (cameraModeRef.current === "fitted") {
      commitTransform(computeFittedTransformForIntent(fittedIntentRef.current), false)
    } else {
      const preserved = preserveManualCameraOnResize({
        prevTransform: transformRef.current,
        prevProjection: prev.projection,
        nextProjection: nationalFit.projection,
        nextIndiaBounds: indiaBounds,
        prevWidth: prev.width,
        prevHeight: prev.height,
        nextWidth: svgWidth,
        nextHeight: svgHeight,
      })
      commitTransform(toSafeTransform(preserved), false)
    }
  }, [
    svgWidth,
    svgHeight,
    nationalFit.projection,
    indiaBounds,
    computeFittedTransformForIntent,
    commitTransform,
  ])

  // Animate camera when State filter changes (never spuriously re-triggered on resize)
  const prevSelectedStateRef = useRef(selectedState)
  useEffect(() => {
    const stateChanged = prevSelectedStateRef.current !== selectedState
    prevSelectedStateRef.current = selectedState
    if (!stateChanged && !pendingDistrictFrameRef.current) return

    if (pendingDistrictFrameRef.current) {
      const pending = pendingDistrictFrameRef.current
      pendingDistrictFrameRef.current = null
      const framed = getSingleDistrictTransform(pending)
      if (framed) {
        cameraModeRef.current = "fitted"
        fittedIntentRef.current = { type: "district", item: pending }
        commitTransform(framed, true)
        return
      }
    }
    if (searchQuery.trim().length > 0) return
    cameraModeRef.current = "fitted"
    fittedIntentRef.current =
      selectedState && selectedState !== "ALL"
        ? { type: "state", state: selectedState }
        : { type: "national" }
    commitTransform(getStateOrNationalTransform(selectedState), true)
  }, [
    selectedState,
    searchQuery,
    getStateOrNationalTransform,
    getSingleDistrictTransform,
    commitTransform,
  ])

  // 200 ms debounced framing when search query text changes
  const prevSearchQueryRef = useRef(searchQuery)
  useEffect(() => {
    const searchChanged = prevSearchQueryRef.current !== searchQuery
    prevSearchQueryRef.current = searchQuery
    if (!searchChanged) return

    const trimmed = searchQuery.trim()
    if (!trimmed) {
      if (!pendingDistrictFrameRef.current) {
        cameraModeRef.current = "fitted"
        fittedIntentRef.current =
          selectedState && selectedState !== "ALL"
            ? { type: "state", state: selectedState }
            : { type: "national" }
        commitTransform(getStateOrNationalTransform(selectedState), true)
      }
      return
    }

    const timer = setTimeout(() => {
      if (pendingDistrictFrameRef.current) return
      if (plottedDescending.length > 0) {
        cameraModeRef.current = "fitted"
        fittedIntentRef.current = { type: "search" }
        commitTransform(getDotsSubsetTransform(), true)
      }
    }, 200)
    return () => clearTimeout(timer)
  }, [
    searchQuery,
    selectedState,
    plottedDescending,
    getStateOrNationalTransform,
    getDotsSubsetTransform,
    commitTransform,
  ])

  const handleSelectDistrictFromBar = useCallback(
    (district: DistrictDemandItem) => {
      cameraModeRef.current = "fitted"
      fittedIntentRef.current = { type: "district", item: district }
      if (selectedState !== "ALL" && selectedState !== district.state) {
        pendingDistrictFrameRef.current = district
        onSelectState?.("ALL")
      } else {
        const framed = getSingleDistrictTransform(district)
        if (framed) commitTransform(framed, true)
      }
      onFocusDistrictFromSearch?.(district)
    },
    [
      selectedState,
      onSelectState,
      getSingleDistrictTransform,
      commitTransform,
      onFocusDistrictFromSearch,
    ]
  )

  // Handle imperative district suggestion / focus requests emitted by parent filter bar
  const lastHandledDistrictSeqRef = useRef<number | null>(null)
  useEffect(() => {
    if (!focusDistrictRequest) return
    if (lastHandledDistrictSeqRef.current === focusDistrictRequest.seq) return
    lastHandledDistrictSeqRef.current = focusDistrictRequest.seq

    if (focusDistrictRequest.action === "focus-dot") {
      dotRefs.current.get(focusDistrictRequest.district.districtId)?.focus()
      return
    }

    cameraModeRef.current = "fitted"
    fittedIntentRef.current = { type: "district", item: focusDistrictRequest.district }
    if (
      selectedState !== "ALL" &&
      selectedState !== focusDistrictRequest.district.state
    ) {
      pendingDistrictFrameRef.current = focusDistrictRequest.district
      onSelectState?.("ALL")
      return
    }
    const framed = getSingleDistrictTransform(focusDistrictRequest.district)
    if (framed) {
      commitTransform(framed, true)
    }
  }, [
    focusDistrictRequest,
    selectedState,
    onSelectState,
    getSingleDistrictTransform,
    commitTransform,
  ])

  // Helper: SVG bounding box metrics for unified clientToUser / clientDeltaToUser
  const getSvgMetrics = useCallback((): SvgViewportMetrics => {
    const svg = svgRef.current
    if (!svg) {
      return {
        left: 0,
        top: 0,
        width: svgWidth,
        height: svgHeight,
        viewBoxWidth: svgWidth,
        viewBoxHeight: svgHeight,
      }
    }
    const rect = svg.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      viewBoxWidth: svgWidth,
      viewBoxHeight: svgHeight,
    }
  }, [svgWidth, svgHeight])

  // Wheel listener: only zoom when Ctrl/Cmd held; plain scroll lets the page scroll
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return

    const handleWheel = (e: WheelEvent) => {
      if (!shouldHandleWheelZoom(e)) {
        setShowWheelHint(true)
        if (wheelHintTimeoutRef.current) clearTimeout(wheelHintTimeoutRef.current)
        wheelHintTimeoutRef.current = setTimeout(
          () => setShowWheelHint(false),
          1500
        )
        return
      }

      e.preventDefault()
      cameraModeRef.current = "manual"
      const factor = e.deltaY < 0 ? 1.25 : 1 / 1.25
      const focal = clientToUser(e.clientX, e.clientY, getSvgMetrics())
      commitTransform(
        (prev) =>
          zoomAroundPoint(
            prev,
            prev.k * factor,
            focal.x,
            focal.y,
            indiaBounds,
            svgWidth,
            svgHeight
          ),
        false
      )
    }

    svg.addEventListener("wheel", handleWheel, { passive: false })
    return () => {
      svg.removeEventListener("wheel", handleWheel)
      if (wheelHintTimeoutRef.current) clearTimeout(wheelHintTimeoutRef.current)
    }
  }, [getSvgMetrics, indiaBounds, svgWidth, svgHeight, commitTransform])

  // Latest callbacks in refs so window-level gesture listeners stay stable during a press
  const callbacksRef = useRef({
    plottedDescending,
    plottedById,
    selectedState,
    onSelectDistrict,
    onSelectState,
    onHoverDistrict,
  })
  callbacksRef.current = {
    plottedDescending,
    plottedById,
    selectedState,
    onSelectDistrict,
    onSelectState,
    onHoverDistrict,
  }

  const windowMoveRef = useRef<((e: PointerEvent) => void) | null>(null)
  const windowUpRef = useRef<((e: PointerEvent) => void) | null>(null)
  const windowCancelRef = useRef<((e: PointerEvent) => void) | null>(null)

  const detachWindowGestureListeners = useCallback(() => {
    if (windowMoveRef.current) {
      window.removeEventListener("pointermove", windowMoveRef.current)
      windowMoveRef.current = null
    }
    if (windowUpRef.current) {
      window.removeEventListener("pointerup", windowUpRef.current)
      windowUpRef.current = null
    }
    if (windowCancelRef.current) {
      window.removeEventListener("pointercancel", windowCancelRef.current)
      windowCancelRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      detachWindowGestureListeners()
      if (hoverClearTimerRef.current) clearTimeout(hoverClearTimerRef.current)
      if (hoverRafRef.current !== null) cancelAnimationFrame(hoverRafRef.current)
    }
  }, [detachWindowGestureListeners])

  const executePointerEffects = useCallback(
    (
      effects: ReturnType<typeof reduceMapPointer>["effects"],
      clientX: number,
      clientY: number,
      eventType: string
    ) => {
      const metrics = getSvgMetrics()
      const userPt = clientToUser(clientX, clientY, metrics)
      const cam = renderedTransformRef.current
      let hitLabel = "-"

      for (const eff of effects) {
        switch (eff.type) {
          case "capture-pointer": {
            setIsDragging(true)
            try {
              svgRef.current?.setPointerCapture(eff.pointerId)
            } catch {
              // Ignore if capture is unsupported
            }
            hitLabel = `capture:${eff.pointerId}`
            break
          }
          case "release-capture": {
            setIsDragging(false)
            try {
              if (svgRef.current?.hasPointerCapture(eff.pointerId)) {
                svgRef.current.releasePointerCapture(eff.pointerId)
              }
            } catch {
              // Ignore
            }
            break
          }
          case "pan": {
            cameraModeRef.current = "manual"
            const delta = clientDeltaToUser(eff.deltaClientX, eff.deltaClientY, metrics)
            commitTransform(
              clampTransform(
                {
                  k: eff.startCamera.k,
                  x: eff.startCamera.x + delta.dx,
                  y: eff.startCamera.y + delta.dy,
                },
                indiaBounds,
                svgWidth,
                svgHeight
              ),
              false
            )
            hitLabel = "pan"
            break
          }
          case "open-dot": {
            const matched = callbacksRef.current.plottedById.get(eff.districtId)
            if (matched) {
              callbacksRef.current.onHoverDistrict?.(matched.districtId)
              callbacksRef.current.onSelectDistrict(matched)
              hitLabel = `dot:${matched.name}`
            }
            break
          }
          case "toggle-state": {
            const currentSelected = callbacksRef.current.selectedState
            callbacksRef.current.onSelectState?.(
              currentSelected === eff.stateName ? "ALL" : eff.stateName
            )
            hitLabel = `state:${eff.stateName}`
            break
          }
        }
      }

      if (effects.length > 0 || eventType === "pointerdown" || eventType === "pointerup") {
        recordDebugEvent(eventType, clientX, clientY, userPt.x, userPt.y, cam, hitLabel)
      }
    },
    [getSvgMetrics, commitTransform, indiaBounds, recordDebugEvent]
  )

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const metrics = getSvgMetrics()
    const userPt = clientToUser(e.clientX, e.clientY, metrics)
    const cam = renderedTransformRef.current
    const targetEl = e.target as Element | null
    const downStateName =
      targetEl?.closest?.("[data-state-id]")?.getAttribute("data-state-id") ?? null
    const downDot = hitTestDot(userPt, plottedDescending, cam)

    const { state, effects } = reduceMapPointer(pointerStateRef.current, {
      type: "down",
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      button: e.button,
      clientX: e.clientX,
      clientY: e.clientY,
      timeMs: e.timeStamp,
      camera: transformRef.current,
      downDotId: downDot?.districtId ?? null,
      downStateName,
    })
    pointerStateRef.current = state

    if (effects.length > 0) {
      executePointerEffects(effects, e.clientX, e.clientY, "pointerdown-extra")
    } else {
      recordDebugEvent(
        "pointerdown",
        e.clientX,
        e.clientY,
        userPt.x,
        userPt.y,
        cam,
        downDot ? `down-dot:${downDot.name}` : downStateName ? `down-st:${downStateName}` : "empty"
      )
    }

    if (state.phase === "pending" && !windowUpRef.current) {
      const onWinMove = (we: PointerEvent) => {
        const res = reduceMapPointer(pointerStateRef.current, {
          type: "move",
          pointerId: we.pointerId,
          clientX: we.clientX,
          clientY: we.clientY,
        })
        pointerStateRef.current = res.state
        if (res.effects.length > 0) {
          executePointerEffects(res.effects, we.clientX, we.clientY, "pointermove")
        }
        if (res.state.phase === "cancelled" || res.state.phase === "idle") {
          setIsDragging(false)
          detachWindowGestureListeners()
        }
      }

      const onWinUp = (we: PointerEvent) => {
        const currentMetrics = getSvgMetrics()
        const elAtPoint =
          document.elementFromPoint(we.clientX, we.clientY) ??
          (we.target as Element | null)
        const upStateName =
          elAtPoint?.closest?.("[data-state-id]")?.getAttribute("data-state-id") ?? null

        const res = reduceMapPointer(pointerStateRef.current, {
          type: "up",
          pointerId: we.pointerId,
          clientX: we.clientX,
          clientY: we.clientY,
          metrics: currentMetrics,
          dots: callbacksRef.current.plottedDescending,
          camera: renderedTransformRef.current,
          upStateName,
        })
        pointerStateRef.current = res.state
        if (
          res.effects.some(
            (eff) =>
              eff.type === "open-dot" ||
              eff.type === "toggle-state" ||
              eff.type === "release-capture"
          )
        ) {
          const swallowClick = (ce: MouseEvent) => {
            ce.stopPropagation()
            ce.preventDefault()
          }
          window.addEventListener("click", swallowClick, {
            capture: true,
            once: true,
          })
          setTimeout(
            () => window.removeEventListener("click", swallowClick, { capture: true }),
            450
          )
        }
        executePointerEffects(res.effects, we.clientX, we.clientY, "pointerup")
        setIsDragging(false)
        if (res.state.phase === "idle") {
          detachWindowGestureListeners()
        }
      }

      const onWinCancel = (we: PointerEvent) => {
        const res = reduceMapPointer(pointerStateRef.current, {
          type: "cancel",
          pointerId: we.pointerId,
        })
        pointerStateRef.current = res.state
        executePointerEffects(res.effects, we.clientX, we.clientY, "pointercancel")
        setIsDragging(false)
        detachWindowGestureListeners()
      }

      windowMoveRef.current = onWinMove
      windowUpRef.current = onWinUp
      windowCancelRef.current = onWinCancel
      window.addEventListener("pointermove", onWinMove)
      window.addEventListener("pointerup", onWinUp)
      window.addEventListener("pointercancel", onWinCancel)
    }
  }

  // Coalesced hover detection using pure hitTestDot + 150 ms leave debounce
  const handleSvgPointerMoveHover = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointerStateRef.current.phase === "dragging") return
    latestHoverCoordsRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (hoverRafRef.current !== null) return

    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = null
      const coords = latestHoverCoordsRef.current
      if (!coords) return
      const metrics = getSvgMetrics()
      const userPt = clientToUser(coords.clientX, coords.clientY, metrics)
      const hitDot = hitTestDot(userPt, plottedDescending, renderedTransformRef.current)

      if (hitDot) {
        if (hoverClearTimerRef.current) {
          clearTimeout(hoverClearTimerRef.current)
          hoverClearTimerRef.current = null
        }
        setIsOverDot(true)
        onHoverDistrict?.(hitDot.districtId)
      } else {
        setIsOverDot(false)
        if (!hoverClearTimerRef.current) {
          hoverClearTimerRef.current = setTimeout(() => {
            hoverClearTimerRef.current = null
            onHoverDistrict?.(null)
          }, 150)
        }
      }
    })
  }

  const handleSvgPointerLeaveHover = () => {
    latestHoverCoordsRef.current = null
    setIsOverDot(false)
    if (hoverClearTimerRef.current) clearTimeout(hoverClearTimerRef.current)
    hoverClearTimerRef.current = setTimeout(() => {
      hoverClearTimerRef.current = null
      onHoverDistrict?.(null)
    }, 150)
  }

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const focal = clientToUser(e.clientX, e.clientY, getSvgMetrics())
    if (hitTestDot(focal, plottedDescending, renderedTransformRef.current)) return
    cameraModeRef.current = "manual"
    commitTransform(
      (prev) =>
        zoomAroundPoint(
          prev,
          prev.k * 2,
          focal.x,
          focal.y,
          indiaBounds,
          svgWidth,
          svgHeight
        ),
      true
    )
  }

  const handleZoomButton = (factor: number) => {
    cameraModeRef.current = "manual"
    commitTransform(
      (prev) =>
        zoomAroundPoint(
          prev,
          prev.k * factor,
          svgWidth / 2,
          svgHeight / 2,
          indiaBounds,
          svgWidth,
          svgHeight
        ),
      true
    )
  }

  const handleResetView = () => {
    cameraModeRef.current = "fitted"
    if (searchQuery.trim().length > 0 && plottedDescending.length > 0) {
      fittedIntentRef.current = { type: "search" }
      commitTransform(getDotsSubsetTransform(), true)
    } else {
      fittedIntentRef.current =
        selectedState && selectedState !== "ALL"
          ? { type: "state", state: selectedState }
          : { type: "national" }
      commitTransform(getStateOrNationalTransform(selectedState), true)
    }
  }

  const handleMapGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const stepPan = 56
    if (e.key === "+" || e.key === "=") {
      e.preventDefault()
      handleZoomButton(1.4)
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault()
      handleZoomButton(1 / 1.4)
    } else if (e.key === "0") {
      e.preventDefault()
      handleResetView()
    } else if (
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight"
    ) {
      e.preventDefault()
      cameraModeRef.current = "manual"
      const dx =
        e.key === "ArrowLeft" ? stepPan : e.key === "ArrowRight" ? -stepPan : 0
      const dy =
        e.key === "ArrowUp" ? stepPan : e.key === "ArrowDown" ? -stepPan : 0
      commitTransform(
        (prev) =>
          clampTransform(
            { k: prev.k, x: prev.x + dx, y: prev.y + dy },
            indiaBounds,
            svgWidth,
            svgHeight
          ),
        true
      )
    }
  }

  // Recompute label collision in screen coordinates at current live camera transform
  const highlightedId = activeDistrictId ?? selectedDistrictId ?? null
  const visibleLabels = useMemo(() => {
    const screenCandidates: LabelCandidate[] = []
    for (const d of plottedDescending) {
      const sx = safeRenderedTransform.k * d.cx + safeRenderedTransform.x
      const sy = safeRenderedTransform.k * d.cy + safeRenderedTransform.y
      if (
        sx < -20 ||
        sx > svgWidth + 20 ||
        sy < -20 ||
        sy > svgHeight + 20
      ) {
        continue
      }
      screenCandidates.push({
        districtId: d.districtId,
        name: d.name,
        postings: d.postings,
        x: sx,
        y: sy,
        radius: d.radius,
      })
    }
    const maxLabels =
      safeRenderedTransform.k >= 1.5 ? screenCandidates.length : 5
    return selectVisibleLabels(
      screenCandidates,
      highlightedId,
      svgWidth,
      svgHeight,
      maxLabels
    )
  }, [plottedDescending, highlightedId, safeRenderedTransform, svgWidth, svgHeight])

  const legendTicks = useMemo(
    () => computeLegendTicks(plottedDescending),
    [plottedDescending]
  )
  const legendMax = useMemo(() => {
    if (maxPostingsProp && maxPostingsProp > 0) return maxPostingsProp
    return legendTicks?.max ?? 1
  }, [maxPostingsProp, legendTicks])

  const srSummary = useMemo(
    () =>
      buildGeographicMapSummary({
        districtCount: plottedDescending.length,
        stateCount,
        topDistrict: plottedDescending[0]
          ? {
              name: plottedDescending[0].name,
              state: plottedDescending[0].state,
              postings: plottedDescending[0].postings,
            }
          : null,
        totalPostingsInScope,
        selectedState,
        lowSampleCount,
      }),
    [
      plottedDescending,
      stateCount,
      totalPostingsInScope,
      selectedState,
      lowSampleCount,
    ]
  )

  const activeTitle =
    selectedState !== "ALL"
      ? `${selectedState} Regional Demand`
      : "Regional Hiring Demand Across India"

  const isDefaultView =
    Math.abs(transform.k - 1) < 0.01 &&
    Math.abs(transform.x) < 1 &&
    Math.abs(transform.y) < 1

  const renderStateFills = (
    geometries: {
      name: string
      backendName: string | null
      isMonitored: boolean
      d: string
    }[],
    interactive: boolean
  ) =>
    geometries.map((st) => {
      const nameLower = st.name.toLowerCase()
      const isFocused = focusTopoNames.has(nameLower)
      const isHovered =
        hoveredStateTopoName !== null && nameLower === hoveredStateTopoName

      const fill = isFocused
        ? "#cfe2ff"
        : isHovered && st.isMonitored
        ? "#dbeafe"
        : st.isMonitored
        ? "#eff6ff"
        : "#ffffff"

      return (
        <path
          key={st.name}
          d={st.d}
          fill={fill}
          data-state-id={
            interactive && st.isMonitored && st.backendName
              ? st.backendName
              : undefined
          }
          className={
            interactive && st.isMonitored && onSelectState
              ? "cursor-pointer transition-colors duration-100"
              : undefined
          }
          onMouseEnter={
            interactive && st.isMonitored
              ? () => setHoveredStateTopoName(nameLower)
              : undefined
          }
          onMouseLeave={
            interactive && st.isMonitored
              ? () => setHoveredStateTopoName(null)
              : undefined
          }
        />
      )
    })

  const safeCameraK = Math.max(1, safeRenderedTransform.k)

  return (
    <div className={className}>
      {/* Keyboard skip link before the map controls and 40-stop map */}
      <a
        href={`#${rankedListId}`}
        className="sr-only focus:not-sr-only focus:inline-flex focus:items-center focus:mb-2 focus:px-3 focus:py-1.5 focus:rounded-md focus:border focus:border-border focus:bg-card focus:text-xs focus:font-semibold focus:text-primary focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Skip to ranked list
      </a>

      <figure
        aria-labelledby={titleId}
        aria-describedby={summaryId}
        className="flex flex-col flex-1 min-h-0 gap-2"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 shrink-0">
          <h3
            id={titleId}
            className="font-serif text-base font-semibold text-foreground tracking-tight"
          >
            {activeTitle}
          </h3>
          {legendTicks && (
            <div
              className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground"
              aria-hidden="true"
            >
              <span className="font-medium">Dot area = postings</span>
              <span className="inline-flex items-center gap-2.5 tabular-nums font-mono">
                {[
                  { label: formatInteger(legendTicks.min), val: legendTicks.min },
                  ...(legendTicks.median !== legendTicks.min &&
                  legendTicks.median !== legendTicks.max
                    ? [
                        {
                          label: formatInteger(legendTicks.median),
                          val: legendTicks.median,
                        },
                      ]
                    : []),
                  ...(legendTicks.max !== legendTicks.min
                    ? [
                        {
                          label: formatInteger(legendTicks.max),
                          val: legendTicks.max,
                        },
                      ]
                    : []),
                ].map((sample, idx) => {
                  const r = Math.max(
                    MAP_DEFAULT_MIN_RADIUS,
                    computeDotRadius(sample.val, legendMax)
                  )
                  const box = Math.ceil(r * 2 + 2)
                  return (
                    <span
                      key={`${sample.label}-${idx}`}
                      className="inline-flex items-center gap-1"
                    >
                      <svg
                        width={box}
                        height={box}
                        viewBox={`0 0 ${box} ${box}`}
                        className="shrink-0 overflow-visible"
                      >
                        <circle
                          cx={box / 2}
                          cy={box / 2}
                          r={r}
                          fill="#1e40af"
                          fillOpacity={0.75}
                          stroke="#ffffff"
                          strokeWidth={1}
                        />
                      </svg>
                      <span>{sample.label}</span>
                    </span>
                  )
                })}
              </span>
              {lowSampleCount > 0 && (
                <span className="inline-flex items-center gap-1 text-attention-foreground">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    className="shrink-0"
                  >
                    <circle
                      cx={8}
                      cy={8}
                      r={MAP_LOW_SAMPLE_MIN_RADIUS}
                      fill="transparent"
                      stroke="#ffffff"
                      strokeWidth={3.5}
                    />
                    <circle
                      cx={8}
                      cy={8}
                      r={MAP_LOW_SAMPLE_MIN_RADIUS}
                      fill="transparent"
                      stroke="#92400e"
                      strokeWidth={2}
                      strokeDasharray="3.5 2"
                    />
                  </svg>
                  <span>&lt; 30 (low sample)</span>
                </span>
              )}
            </div>
          )}
        </div>

        <p id={summaryId} className="sr-only">
          {srSummary}
        </p>

        {/* Optional standalone filter bar (hidden on Geographic Insights where parent renders it full-width above columns) */}
        {showFilterBar && (
          <GeographicMapFilterBar
            districts={suggestionDistricts}
            filteredDistricts={plottedDescending}
            monitoredStates={monitoredStates}
            selectedState={selectedState}
            onSelectState={onSelectState}
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            availableMonths={availableMonths}
            monthsLoading={monthsLoading}
            fromDate={fromDate}
            toDate={toDate}
            defaultFromDate={defaultFromDate}
            defaultToDate={defaultToDate}
            onChangeDateRange={onChangeDateRange}
            onFromMonthChange={onFromMonthChange}
            onToMonthChange={onToMonthChange}
            onClearFilters={onClearFilters}
            filterAnnouncement={filterAnnouncementProp}
            onSelectDistrictSuggestion={handleSelectDistrictFromBar}
            onEnterFirstMatch={(first) => dotRefs.current.get(first.districtId)?.focus()}
          />
        )}

        {/* Interactive Map Canvas */}
        <p id={kbdHelpId} className="sr-only">
          Use plus or equals to zoom in, minus to zoom out, arrow keys to
          pan, 0 to reset view, and Tab to move between districts.
        </p>

        <div
          ref={mapCanvasRef}
          role="group"
          tabIndex={0}
          aria-label="Interactive India district demand map"
          aria-describedby={kbdHelpId}
          onKeyDown={handleMapGroupKeyDown}
          className="relative geo-map-panel-height rounded-[12px] border border-border bg-muted overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {/* Top-right overlaid camera controls (>= 44px touch targets) */}
          <div
            data-testid="map-camera-controls"
            className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5"
          >
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => handleZoomButton(1.4)}
              disabled={transform.k >= MAP_MAX_ZOOM - 0.01}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-border bg-card/90 backdrop-blur-xs text-foreground shadow-xs hover:bg-card disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => handleZoomButton(1 / 1.4)}
              disabled={transform.k <= MAP_MIN_ZOOM + 0.01}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-border bg-card/90 backdrop-blur-xs text-foreground shadow-xs hover:bg-card disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Reset map view"
              onClick={handleResetView}
              disabled={isDefaultView && selectedState === "ALL"}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border bg-card/90 backdrop-blur-xs px-2.5 py-1.5 text-xs font-medium text-foreground shadow-xs hover:bg-card disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Reset view</span>
            </button>
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMoveHover}
            onPointerLeave={handleSvgPointerLeaveHover}
            onDoubleClick={handleDoubleClick}
            style={{
              touchAction: transform.k > 1 ? "none" : "pan-y",
            }}
            className={`w-full h-full block select-none ${
              isDragging
                ? "cursor-grabbing"
                : isOverDot
                ? "cursor-pointer"
                : transform.k > 1
                ? "cursor-grab"
                : "cursor-default"
            }`}
            aria-hidden={false}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={0} y={0} width={svgWidth} height={svgHeight} />
              </clipPath>
            </defs>

              <g clipPath={`url(#${clipId})`}>
                {/* Single SVG user-unit camera group ({k, x, y}) */}
                <g
                  transform={`translate(${safeRenderedTransform.x.toFixed(
                    3
                  )}, ${safeRenderedTransform.y.toFixed(
                    3
                  )}) scale(${safeRenderedTransform.k.toFixed(4)})`}
                >
                  {/* Adaptive graticule lines */}
                  <path
                    d={graticulePath}
                    fill="none"
                    stroke="#cbd5e1"
                    strokeWidth={0.7}
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                    aria-hidden="true"
                  />

                  {/* Coarse 1km State Fills & Borders (fades out once 0.3km detail fades in) */}
                  <g
                    aria-hidden="true"
                    style={{
                      opacity: showDetailLayer && detailStateGeometries ? 0 : 1,
                      transition: reducedMotion ? "none" : "opacity 150ms ease-out",
                    }}
                  >
                    <g>{renderStateFills(coarseStateGeometries, !showDetailLayer)}</g>
                    <g className="pointer-events-none">
                      <path
                        d={coarseBorderPaths.interior}
                        fill="none"
                        stroke="#64748b"
                        strokeWidth={borderWidths.interior}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        d={coarseBorderPaths.exterior}
                        fill="none"
                        stroke="#475569"
                        strokeWidth={borderWidths.exterior}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  </g>

                  {/* Detailed 0.3km State Fills & Borders (lazy imported on k >= 3 or any focus state) */}
                  {detailStateGeometries && detailBorderPaths && (
                    <g
                      aria-hidden="true"
                      style={{
                        opacity: showDetailLayer ? 1 : 0,
                        transition: reducedMotion ? "none" : "opacity 150ms ease-out",
                      }}
                    >
                      <g>{renderStateFills(detailStateGeometries, showDetailLayer)}</g>
                      <g className="pointer-events-none">
                        <path
                          d={detailBorderPaths.interior}
                          fill="none"
                          stroke="#64748b"
                          strokeWidth={borderWidths.interior}
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d={detailBorderPaths.exterior}
                          fill="none"
                          stroke="#475569"
                          strokeWidth={borderWidths.exterior}
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    </g>
                  )}

                  {/* Focus states crisp 2px deep-blue highlight outline */}
                  {focusTopoNames.size > 0 && (
                    <g aria-hidden="true" className="pointer-events-none">
                      {(showDetailLayer && detailStateGeometries
                        ? detailStateGeometries
                        : coarseStateGeometries
                      )
                        .filter((s) => focusTopoNames.has(s.name.toLowerCase()))
                        .map((s) => (
                          <path
                            key={`focus-${s.name}`}
                            d={s.d}
                            fill="none"
                            stroke="#1e40af"
                            strokeWidth={2}
                            strokeLinejoin="round"
                            vectorEffect="non-scaling-stroke"
                          />
                        ))}
                    </g>
                  )}

                  {/* 40 District Dots: outer <g> ONLY translates(cx, cy); NO inner scale/press transforms */}
                  <g>
                    {plottedDescending.map((d, index) => {
                      const isActive =
                        activeDistrictId === d.districtId ||
                        selectedDistrictId === d.districtId
                      const hitRadius = Math.max(MAP_MIN_HIT_RADIUS, d.radius + 4)
                      const focusRingR = Math.max(d.radius + 4, 8)
                      const entryDelayMs = Math.min(index * 15, 585)
                      const useEntryAnim = !reducedMotion && !entryAnimDone

                      return (
                        <g
                          key={d.districtId}
                          ref={(el) => {
                            if (el) dotRefs.current.set(d.districtId, el)
                            else dotRefs.current.delete(d.districtId)
                          }}
                          transform={`translate(${d.cx}, ${d.cy})`}
                          role="button"
                          tabIndex={0}
                          aria-label={`${d.name}, ${d.state}: ${formatInteger(
                            d.postings
                          )} postings (${d.sharePct.toFixed(1)}% of scope)${
                            d.lowSample ? ", low sample" : ""
                          }`}
                          aria-pressed={selectedDistrictId === d.districtId}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              e.stopPropagation()
                              onSelectDistrict(d)
                            }
                          }}
                          onFocus={() => {
                            onHoverDistrict?.(d.districtId)
                            if (lastInteractionKeyboardRef.current) {
                              commitTransform(
                                (prev) =>
                                  panToKeepPointVisible(
                                    prev,
                                    d.cx,
                                    d.cy,
                                    svgWidth,
                                    svgHeight,
                                    indiaBounds,
                                    48
                                  ),
                                true
                              )
                            }
                          }}
                          onBlur={() => onHoverDistrict?.(null)}
                          className="cursor-pointer outline-none focus-visible:[&_.dot-focus-halo]:opacity-100 focus-visible:[&_.dot-focus-ring]:opacity-100"
                        >
                          {/* Non-animated invisible hit circle (>= max(12, visible r + 4) converted to user units) */}
                          <circle
                            cx={0}
                            cy={0}
                            r={hitRadius / safeCameraK}
                            fill="transparent"
                          />

                          {/* Active/focus ring toggled by opacity/stroke only */}
                          <circle
                            cx={0}
                            cy={0}
                            r={(focusRingR - 1) / safeCameraK}
                            fill="none"
                            stroke="#ffffff"
                            strokeWidth={2.5}
                            vectorEffect="non-scaling-stroke"
                            className="dot-focus-halo pointer-events-none opacity-0"
                            style={isActive ? { opacity: 1 } : undefined}
                          />
                          <circle
                            cx={0}
                            cy={0}
                            r={focusRingR / safeCameraK}
                            fill="none"
                            stroke="#1e40af"
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                            className="dot-focus-ring pointer-events-none opacity-0"
                            style={isActive ? { opacity: 1 } : undefined}
                          />

                          {d.lowSample ? (
                            <>
                              <circle
                                cx={0}
                                cy={0}
                                r={d.radius / safeCameraK}
                                fill="transparent"
                                stroke="#ffffff"
                                strokeWidth={4}
                                vectorEffect="non-scaling-stroke"
                                className={
                                  useEntryAnim ? "dot-entry-fade" : undefined
                                }
                                style={
                                  useEntryAnim
                                    ? {
                                        animationDuration: "100ms",
                                        animationDelay: `${entryDelayMs}ms`,
                                        animationFillMode: "both",
                                      }
                                    : undefined
                                }
                              />
                              <circle
                                cx={0}
                                cy={0}
                                r={d.radius / safeCameraK}
                                fill="transparent"
                                stroke="#92400e"
                                strokeWidth={2}
                                strokeDasharray="4 2.5"
                                vectorEffect="non-scaling-stroke"
                                className={
                                  useEntryAnim ? "dot-entry-fade" : undefined
                                }
                                style={
                                  useEntryAnim
                                    ? {
                                        animationDuration: "100ms",
                                        animationDelay: `${entryDelayMs}ms`,
                                        animationFillMode: "both",
                                      }
                                    : undefined
                                }
                              />
                            </>
                          ) : (
                            <circle
                              cx={0}
                              cy={0}
                              r={d.radius / safeCameraK}
                              fill="#1e40af"
                              fillOpacity={isActive ? 0.92 : 0.75}
                              stroke="#ffffff"
                              strokeWidth={isActive ? 2 : 1.5}
                              vectorEffect="non-scaling-stroke"
                              className={
                                useEntryAnim ? "dot-entry-fade" : undefined
                              }
                              style={
                                useEntryAnim
                                  ? {
                                      animationDuration: "100ms",
                                      animationDelay: `${entryDelayMs}ms`,
                                      animationFillMode: "both",
                                    }
                                  : undefined
                              }
                            />
                          )}
                        </g>
                      )
                    })}
                  </g>
                </g>

                {/* Screen-space State Name Labels (focus states always + neighbouring states at k >= 2) */}
                {/* Contrast >= 4.5:1 on every fill: #1e3a8a (7.88:1 on #cfe2ff), #334155 (>=7.88:1), #475569 (>=5.76:1) */}
                <g aria-hidden="true" className="pointer-events-none">
                  {coarseStateGeometries.map((st) => {
                    const nameLower = st.name.toLowerCase()
                    const isFocused = focusTopoNames.has(nameLower)
                    const isHovered =
                      hoveredStateTopoName !== null &&
                      nameLower === hoveredStateTopoName
                    const showNeighbourLabels = safeRenderedTransform.k >= 2
                    if (!isFocused && !showNeighbourLabels && !isHovered) {
                      return null
                    }
                    const [cx, cy] = st.centroid
                    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
                      return null
                    }
                    const sx =
                      safeRenderedTransform.k * cx + safeRenderedTransform.x
                    const sy =
                      safeRenderedTransform.k * cy + safeRenderedTransform.y
                    if (
                      sx < -40 ||
                      sx > svgWidth + 40 ||
                      sy < -20 ||
                      sy > svgHeight + 20
                    ) {
                      return null
                    }
                    return (
                      <text
                        key={`st-lbl-${st.name}`}
                        x={sx}
                        y={sy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={
                          isFocused
                            ? "font-sans text-[10px] font-semibold uppercase tracking-wider fill-[#1e3a8a]"
                            : st.isMonitored
                            ? "font-sans text-[9.5px] font-semibold uppercase tracking-wider fill-[#334155]"
                            : "font-sans text-[9px] font-medium uppercase tracking-wider fill-[#475569]"
                        }
                        style={{
                          paintOrder: "stroke",
                          stroke: isFocused
                            ? "#cfe2ff"
                            : st.isMonitored
                            ? "#eff6ff"
                            : "#ffffff",
                          strokeWidth: 3,
                          strokeLinejoin: "round",
                        }}
                      >
                        {st.name}
                      </text>
                    )
                  })}
                </g>

                {/* Screen-space Direct District Labels */}
                <g aria-hidden="true" className="pointer-events-none">
                  {visibleLabels.map((lbl) => {
                    const isActive = highlightedId === lbl.districtId
                    return (
                      <text
                        key={`lbl-${lbl.districtId}`}
                        x={lbl.x}
                        y={lbl.y}
                        textAnchor={lbl.anchor}
                        className={
                          isActive
                            ? "font-sans text-[11px] font-bold fill-[#0f172a]"
                            : "font-sans text-[10px] font-medium fill-[#0f172a]"
                        }
                        style={{
                          paintOrder: "stroke",
                          stroke: "#ffffff",
                          strokeWidth: 3,
                          strokeLinejoin: "round",
                        }}
                      >
                        {lbl.name}
                      </text>
                    )
                  })}
                </g>

                {/* Screen-space Graticule Degree Labels (#334155 on #f1f5f9 sea = 9.45:1) */}
                <g aria-hidden="true" className="pointer-events-none">
                  {graticuleLabels.latLabels.map((lbl) => (
                    <text
                      key={lbl.key}
                      x={lbl.x}
                      y={lbl.y}
                      textAnchor="start"
                      className="font-mono text-[10px] font-medium fill-[#334155]"
                      style={{
                        paintOrder: "stroke",
                        stroke: "#f1f5f9",
                        strokeWidth: 3,
                        strokeLinejoin: "round",
                      }}
                    >
                      {lbl.text}
                    </text>
                  ))}
                  {graticuleLabels.lonLabels.map((lbl) => (
                    <text
                      key={lbl.key}
                      x={lbl.x}
                      y={lbl.y}
                      textAnchor="middle"
                      className="font-mono text-[10px] font-medium fill-[#334155]"
                      style={{
                        paintOrder: "stroke",
                        stroke: "#f1f5f9",
                        strokeWidth: 3,
                        strokeLinejoin: "round",
                      }}
                    >
                      {lbl.text}
                    </text>
                  ))}
                </g>

                {/* Cartographic Scale Bar (#0f172a on #f8fafc = 17.06:1) */}
                {scaleBar && (
                  <g
                    aria-hidden="true"
                    transform={`translate(22, ${svgHeight - 34})`}
                    className="pointer-events-none"
                  >
                    <rect
                      x={-8}
                      y={-14}
                      width={scaleBar.widthPx + 16}
                      height={22}
                      rx={4}
                      fill="#f8fafc"
                      fillOpacity={0.94}
                      stroke="#cbd5e1"
                      strokeWidth={0.75}
                    />
                    <polyline
                      points={`0,-4 0,0 ${scaleBar.widthPx},0 ${scaleBar.widthPx},-4`}
                      fill="none"
                      stroke="#0f172a"
                      strokeWidth={1.5}
                    />
                    <text
                      x={scaleBar.widthPx / 2}
                      y={-4}
                      textAnchor="middle"
                      className="font-mono text-[10px] font-medium fill-[#0f172a]"
                    >
                      {scaleBar.label}
                    </text>
                  </g>
                )}
              </g>
            </svg>

            {/* Plain-wheel hint positioned below top-right camera controls */}
            {showWheelHint && (
              <div
                role="status"
                className="pointer-events-none absolute top-14 right-2.5 z-10 rounded-md border border-border bg-card/95 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-resting"
              >
                Ctrl + scroll to zoom
              </div>
            )}

            {/* Zero-match overlay */}
            {plottedDescending.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
                <div className="pointer-events-auto rounded-lg border border-border bg-card/95 px-4 py-3 text-center shadow-resting max-w-xs space-y-1.5">
                  <p className="text-xs font-semibold text-foreground">
                    {searchQuery.trim()
                      ? `No district matches "${searchQuery.trim()}"`
                      : "No districts match the active filters"}
                  </p>
                  {searchQuery.trim() && onSearchChange && (
                    <button
                      type="button"
                      onClick={() => onSearchChange("")}
                      className="text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-2 py-1"
                    >
                      Clear search
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

        {/* Unmatched districts caution if backend adds unmapped district */}
        {unmatchedCount > 0 && (
          <p className="text-xs font-medium text-attention-foreground shrink-0">
            {unmatchedCount === 1
              ? "1 district is not shown on the map"
              : `${unmatchedCount} districts are not shown on the map`}
          </p>
        )}

        {/* Always-visible editorial honesty caption & required attributions */}
        <figcaption className="shrink-0 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
          <p>
            Showing {plottedDescending.length}{" "}
            {plottedDescending.length === 1
              ? "monitored regional hub"
              : "monitored regional hubs"}{" "}
            in {stateCount} {stateCount === 1 ? "state" : "states"} (synthetic
            postings). Unshaded areas are not in the monitored sample, which is
            not the same as zero demand.
          </p>
          <p>
            State boundaries:{" "}
            <a
              href="https://github.com/datameet/maps"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              Data&#123;Meet&#125; Community Maps
            </a>{" "}
            (
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              CC BY 4.0
            </a>{" "}
            /{" "}
            <a
              href="https://creativecommons.org/licenses/by/2.5/in/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              CC BY 2.5 India
            </a>
            ), simplified for display. Dots mark approximate district centres.
            Map for illustration only.
          </p>
          <p>
            Contains information from geoBoundaries / Pathways Data Pvt. Ltd.
            (lgdirectory.gov.in), made available under the{" "}
            <a
              href="https://opendatacommons.org/licenses/odbl/1-0/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              Open Database License (ODbL)
            </a>
            .
          </p>
        </figcaption>
      </figure>

      {/* Dev-only gesture debug overlay (?mapdebug=1 in non-production) */}
      {process.env.NODE_ENV !== "production" && debugEnabled && (
        <aside
          aria-label="Map gesture debug log"
          className="fixed bottom-3 right-3 z-50 w-80 max-h-64 overflow-y-auto rounded-lg border border-border bg-card/95 p-2.5 shadow-raised text-[10px] font-mono text-foreground"
        >
          <div className="font-semibold border-b border-border pb-1 mb-1">
            Map Gesture Debug (?mapdebug=1)
          </div>
          {debugLogs.length === 0 ? (
            <div className="text-muted-foreground">Interact with the map to log gestures.</div>
          ) : (
            <ul className="space-y-0.5">
              {debugLogs.map((log) => (
                <li key={log.seq} className="truncate">
                  #{log.seq} {log.eventType} c=({log.client}) u=({log.user}) {log.camera} [{log.hit}]
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
    </div>
  )
}
