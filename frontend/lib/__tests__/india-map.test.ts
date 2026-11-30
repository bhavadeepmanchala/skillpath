import { describe, it, expect } from "vitest"
import React from "react"
import { renderToString } from "react-dom/server"
import { geoContains, geoPath } from "d3-geo"
import type { Geometry } from "geojson"
import indiaStatesTopology from "../geo/india-states.topo.json"
import indiaStatesDetailTopology from "../geo/india-states-detail.topo.json"
import {
  BACKEND_STATE_TO_TOPO_NAME,
  DISTRICT_CENTROIDS,
  findDistrictCentroid,
  resolveTopoStateName,
} from "../geo/district-centroids"
import {
  clampTransform,
  clampZoom,
  computeDotRadius,
  computeDotsFitTransform,
  computeDrawnDotRadius,
  computeFitBoundsForPanel,
  computeFitBoundsTransform,
  computeFocusStates,
  computeGraticuleLabels,
  computeLegendTicks,
  computePanelDotsPadding,
  computePanelStatePadding,
  computeScaleBar,
  computeViewFit,
  extractIndiaStateMeshes,
  extractIndiaStates,
  filterDistrictsByQuery,
  getBorderStrokeWidths,
  getGraticuleStep,
  IDENTITY_TRANSFORM,
  isDragGesture,
  isFiniteTransform,
  isLowSampleDistrictDot,
  MAP_DEFAULT_MAX_RADIUS,
  MAP_DEFAULT_MIN_RADIUS,
  MAP_LOW_SAMPLE_MIN_RADIUS,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  MAP_SINGLE_SEARCH_ZOOM,
  panToKeepPointVisible,
  preserveManualCameraOnResize,
  selectVisibleLabels,
  shouldHandleWheelZoom,
  shouldMapColumnBeSticky,
  sortDistrictsForDraw,
  zoomAroundPoint,
  type MapBounds,
} from "../geo/india-map-logic"
import { GeographicMapFilterBar, IndiaMap } from "../../components/ui-kit"
import { buildGeographicMapSummary } from "../findings"
import { LOW_SAMPLE_THRESHOLD } from "../demand-api"

function pointToPolygonEdgeKm(
  lon: number,
  lat: number,
  geom: Geometry
): number {
  const R = 6371
  const cosLat = Math.cos((lat * Math.PI) / 180)
  const toKm = ([x, y]: number[]): [number, number] => [
    (((x - lon) * Math.PI) / 180) * R * cosLat,
    (((y - lat) * Math.PI) / 180) * R,
  ]

  let minD2 = Infinity
  const checkRing = (ring: number[][]) => {
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, ay] = toKm(ring[i])
      const [bx, by] = toKm(ring[i + 1])
      const dx = bx - ax
      const dy = by - ay
      let t = 0
      if (dx !== 0 || dy !== 0) {
        t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
      }
      const px = ax + t * dx
      const py = ay + t * dy
      const d2 = px * px + py * py
      if (d2 < minD2) minD2 = d2
    }
  }

  if (geom.type === "Polygon") {
    geom.coordinates.forEach(checkRing)
  } else if (geom.type === "MultiPolygon") {
    geom.coordinates.forEach((poly) => poly.forEach(checkRing))
  }
  return Math.sqrt(minD2)
}

/**
 * Documented exceptions where an un-nudged district centroid falls just outside
 * its state's 1 km Douglas-Peucker simplified border in india-states.topo.json.
 */
const KNOWN_SIMPLIFIED_BORDER_EXCEPTIONS: Readonly<Record<string, number>> = {
  "Kamrup Metropolitan": 1.45,
}

describe("india-map-logic", () => {
  it("computes monotonic area-proportional dot radii within range and handles zero/missing postings", () => {
    const maxP = 2500
    const rMax = computeDotRadius(2500, maxP)
    const rMid = computeDotRadius(1250, maxP)
    const rQuarter = computeDotRadius(625, maxP)
    const rTiny = computeDotRadius(10, maxP)

    expect(rMax).toBe(MAP_DEFAULT_MAX_RADIUS)
    expect(rMax).toBeGreaterThan(rMid)
    expect(rMid).toBeGreaterThan(rQuarter)
    expect(rQuarter).toBeGreaterThan(rTiny)
    expect(rTiny).toBe(MAP_DEFAULT_MIN_RADIUS)

    // Area proportionality: (r1 / r2)^2 == p1 / p2 for un-clamped values
    expect((rMax * rMax) / (rMid * rMid)).toBeCloseTo(2500 / 1250, 5)
    expect((rMax * rMax) / (rQuarter * rQuarter)).toBeCloseTo(2500 / 625, 5)

    // Zero or missing postings handled cleanly
    expect(computeDotRadius(0, maxP)).toBe(0)
    expect(computeDotRadius(-5, maxP)).toBe(0)
    expect(computeDotRadius(null, maxP)).toBe(0)
    expect(computeDotRadius(undefined, maxP)).toBe(0)
    expect(computeDotRadius(NaN, maxP)).toBe(0)
    expect(computeDotRadius(100, 0)).toBe(0)
  })

  it("sorts draw order descending by postings with alphabetical tie-break", () => {
    const sorted = sortDistrictsForDraw([
      { name: "Pune", postings: 1000 },
      { name: "Chennai", postings: 1000 },
      { name: "Bengaluru Urban", postings: 2500 },
      { name: "Araria", postings: 250 },
    ])
    expect(sorted.map((d) => d.name)).toEqual([
      "Bengaluru Urban",
      "Chennai",
      "Pune",
      "Araria",
    ])
  })

  it("validates 40 unique centroids, India bounding box, all 16 states, and geoContains with explicit exceptions", () => {
    expect(DISTRICT_CENTROIDS).toHaveLength(40)

    const uniqueKeys = new Set(
      DISTRICT_CENTROIDS.map((d) => `${d.name}::${d.state}`)
    )
    expect(uniqueKeys.size).toBe(40)

    const uniqueStates = Array.from(
      new Set(DISTRICT_CENTROIDS.map((d) => d.state))
    )
    expect(uniqueStates).toHaveLength(16)

    const statesFC = extractIndiaStates(indiaStatesTopology)
    expect(statesFC.features).toHaveLength(36)

    for (const backendState of uniqueStates) {
      const topoName = resolveTopoStateName(backendState)
      expect(topoName).not.toBeNull()
      const matched = statesFC.features.find(
        (f) => f.properties.ST_NM === topoName
      )
      expect(matched).toBeDefined()
    }
    expect(Object.keys(BACKEND_STATE_TO_TOPO_NAME)).toHaveLength(16)

    const outsideObserved: Record<string, number> = {}

    for (const entry of DISTRICT_CENTROIDS) {
      expect(entry.lat).toBeGreaterThanOrEqual(6)
      expect(entry.lat).toBeLessThanOrEqual(38)
      expect(entry.lon).toBeGreaterThanOrEqual(68)
      expect(entry.lon).toBeLessThanOrEqual(98)

      expect(findDistrictCentroid(entry.name, entry.state)).toEqual(entry)

      const topoName = resolveTopoStateName(entry.state)!
      const stateFeature = statesFC.features.find(
        (f) => f.properties.ST_NM === topoName
      )!

      const inside = geoContains(stateFeature, [entry.lon, entry.lat])
      if (!inside) {
        const km = pointToPolygonEdgeKm(
          entry.lon,
          entry.lat,
          stateFeature.geometry
        )
        outsideObserved[entry.name] = Number(km.toFixed(2))
      }
    }

    expect(Object.keys(outsideObserved).sort()).toEqual(
      Object.keys(KNOWN_SIMPLIFIED_BORDER_EXCEPTIONS).sort()
    )
    for (const [name, km] of Object.entries(outsideObserved)) {
      expect(km).toBeCloseTo(KNOWN_SIMPLIFIED_BORDER_EXCEPTIONS[name], 1)
    }

    // Missing district returns null without throwing
    expect(findDistrictCentroid("Unknown District", "Karnataka")).toBeNull()
  })

  it("handles label collisions while always keeping the active district label", () => {
    const candidates = [
      { districtId: 1, name: "Bengaluru Urban", postings: 2500, x: 250, y: 420, radius: 14 },
      { districtId: 2, name: "Gurugram", postings: 2300, x: 240, y: 180, radius: 13 },
      // Collides closely with Gurugram (x: 240, y: 180)
      { districtId: 3, name: "Faridabad", postings: 1500, x: 248, y: 182, radius: 10 },
      { districtId: 4, name: "Pune", postings: 2200, x: 180, y: 360, radius: 13 },
      { districtId: 5, name: "Chennai", postings: 2100, x: 310, y: 440, radius: 12 },
      { districtId: 6, name: "Koraput", postings: 320, x: 380, y: 340, radius: 5 },
    ]

    // Without active district: Faridabad hidden due to collision with Gurugram, Koraput beyond top 5
    const defaultLabels = selectVisibleLabels(candidates, null, 640, 680, 5)
    expect(defaultLabels.map((l) => l.name)).toContain("Gurugram")
    expect(defaultLabels.map((l) => l.name)).not.toContain("Faridabad")
    expect(defaultLabels.map((l) => l.name)).not.toContain("Koraput")

    // With Faridabad active: Faridabad is guaranteed shown even though it collides with Gurugram
    const activeCollision = selectVisibleLabels(candidates, 3, 640, 680, 5)
    expect(activeCollision.map((l) => l.name)).toContain("Faridabad")
    expect(activeCollision.map((l) => l.name)).not.toContain("Gurugram")

    // With rank-6 Koraput active: Koraput is shown
    const activeRank6 = selectVisibleLabels(candidates, 6, 640, 680, 5)
    expect(activeRank6.map((l) => l.name)).toContain("Koraput")
  })

  it("applies the existing low-sample threshold rule to map dots", () => {
    expect(isLowSampleDistrictDot(0)).toBe(true)
    expect(isLowSampleDistrictDot(LOW_SAMPLE_THRESHOLD - 1)).toBe(true)
    expect(isLowSampleDistrictDot(LOW_SAMPLE_THRESHOLD)).toBe(false)
    expect(isLowSampleDistrictDot(500)).toBe(false)
  })

  it("computes finite zoom fits for national view and every one of the 16 states", () => {
    const statesFC = extractIndiaStates(indiaStatesTopology)
    const national = computeViewFit(statesFC, "ALL", 640, 680, 18)
    expect(national.isStateZoom).toBe(false)
    expect(Number.isFinite(national.scale)).toBe(true)
    expect(national.scale).toBeGreaterThan(0)
    expect(Number.isFinite(national.translate[0])).toBe(true)
    expect(Number.isFinite(national.translate[1])).toBe(true)

    for (const backendState of Object.keys(BACKEND_STATE_TO_TOPO_NAME)) {
      const fit = computeViewFit(statesFC, backendState, 640, 680, 18)
      expect(fit.isStateZoom).toBe(true)
      expect(fit.scale).toBeGreaterThan(national.scale)
      expect(Number.isFinite(fit.scale)).toBe(true)
      expect(Number.isFinite(fit.translate[0])).toBe(true)
      expect(Number.isFinite(fit.translate[1])).toBe(true)
    }
  })

  it("builds deterministic screen-reader map summaries with singular/plural and zero-district fallback", () => {
    expect(
      buildGeographicMapSummary({
        districtCount: 0,
        stateCount: 0,
        totalPostingsInScope: 0,
      })
    ).toBe(
      "No monitored districts match the current filters. Adjust the state or date filters to inspect regional hiring demand."
    )

    expect(
      buildGeographicMapSummary({
        districtCount: 1,
        stateCount: 1,
        topDistrict: { name: "Ranchi", state: "Jharkhand", postings: 1 },
        totalPostingsInScope: 1,
        selectedState: "Jharkhand",
        lowSampleCount: 1,
      })
    ).toBe(
      "Map of synthetic hiring demand showing 1 monitored district in Jharkhand, totalling 1 posting. Highest volume is Ranchi (Jharkhand) with 1 posting. 1 district has fewer than 30 postings (low sample). The full ranked list of districts follows below."
    )

    const allSummary = buildGeographicMapSummary({
      districtCount: 40,
      stateCount: 16,
      topDistrict: { name: "Bengaluru Urban", state: "Karnataka", postings: 2500 },
      totalPostingsInScope: 40000,
      selectedState: "ALL",
      lowSampleCount: 0,
    })
    expect(allSummary).toContain("40 monitored districts across 16 states")
    expect(allSummary).toContain("40,000 postings")
    expect(allSummary).toContain("Bengaluru Urban (Karnataka)")
    expect(allSummary).not.toContain("low sample")
  })

  it("computes min, median, and max legend ticks from current filtered data", () => {
    expect(computeLegendTicks([])).toBeNull()
    expect(
      computeLegendTicks([
        { postings: 200 },
        { postings: 1200 },
        { postings: 600 },
      ])
    ).toEqual({ min: 200, median: 600, max: 1200 })
  })

  it("extracts interior and exterior state boundary meshes and enforces minimum 6px low-sample rings", () => {
    const meshes = extractIndiaStateMeshes(indiaStatesTopology)
    expect(meshes.interior.coordinates.length).toBeGreaterThan(0)
    expect(meshes.exterior.coordinates.length).toBeGreaterThan(0)

    expect(computeDrawnDotRadius(12, 2500)).toBe(MAP_LOW_SAMPLE_MIN_RADIUS)
    expect(computeDrawnDotRadius(2500, 2500)).toBe(MAP_DEFAULT_MAX_RADIUS)
  })

  it("clamps zoom (1 to 10), zooms around a fixed focal point, and clamps pan within viewport", () => {
    expect(clampZoom(0.5)).toBe(MAP_MIN_ZOOM)
    expect(clampZoom(1)).toBe(1)
    expect(clampZoom(4.2)).toBe(4.2)
    expect(clampZoom(25)).toBe(MAP_MAX_ZOOM)
    expect(clampZoom(NaN)).toBe(MAP_MIN_ZOOM)

    const indiaBounds: MapBounds = [
      [18, 18],
      [622, 662],
    ]
    const focalX = 280
    const focalY = 390
    const start = { k: 1.5, x: -90, y: -110 }
    const worldBeforeX = (focalX - start.x) / start.k
    const worldBeforeY = (focalY - start.y) / start.k

    const zoomed = zoomAroundPoint(start, 3.0, focalX, focalY, indiaBounds, 640, 680)
    const worldAfterX = (focalX - zoomed.x) / zoomed.k
    const worldAfterY = (focalY - zoomed.y) / zoomed.k
    expect(zoomed.k).toBe(3)
    expect(worldAfterX).toBeCloseTo(worldBeforeX, 5)
    expect(worldAfterY).toBeCloseTo(worldBeforeY, 5)

    // Pan clamping keeps India extent overlapping the viewport on all sides
    const farOff = clampTransform({ k: 2, x: 5000, y: -5000 }, indiaBounds, 640, 680)
    expect(farOff.k * indiaBounds[0][0] + farOff.x).toBeLessThan(640)
    expect(farOff.k * indiaBounds[1][1] + farOff.y).toBeGreaterThan(0)

    // Auto-pan keeps off-screen focused dot visible
    const panned = panToKeepPointVisible(
      { k: 4, x: -1200, y: -1200 },
      100,
      100,
      640,
      680,
      indiaBounds,
      48
    )
    expect(panned.k * 100 + panned.x).toBeGreaterThanOrEqual(48)
    expect(panned.k * 100 + panned.y).toBeGreaterThanOrEqual(48)
  })

  it("computes fit-bounds transforms for states and searched dot subsets (zero, one capped at k=5, many)", () => {
    const statesFC = extractIndiaStates(indiaStatesTopology)
    const fit = computeViewFit(statesFC, "ALL", 640, 680, 18)
    const pathGen = geoPath(fit.projection)
    const indiaBounds = pathGen.bounds(statesFC) as MapBounds

    // State fit (Karnataka)
    const karnataka = statesFC.features.find(
      (f) => f.properties.ST_NM === "Karnataka"
    )!
    const kaFit = computeFitBoundsTransform(
      pathGen.bounds(karnataka) as MapBounds,
      640,
      680,
      36,
      indiaBounds
    )
    expect(kaFit.k).toBeGreaterThan(1.5)
    expect(kaFit.k).toBeLessThanOrEqual(MAP_MAX_ZOOM)

    // Zero dots -> identity
    expect(
      computeDotsFitTransform([], 640, 680, 64, indiaBounds)
    ).toEqual(IDENTITY_TRANSFORM)

    // Single dot -> capped at k = 5 and centered
    const [bx, by] = fit.projection([77.5829, 12.9491])!
    const singleFit = computeDotsFitTransform(
      [{ cx: bx, cy: by }],
      640,
      680,
      64,
      indiaBounds
    )
    expect(singleFit.k).toBe(MAP_SINGLE_SEARCH_ZOOM)

    // Multiple dots -> fits all points inside viewport
    const [px, py] = fit.projection([74.07, 18.5717])!
    const [nx, ny] = fit.projection([79.088, 21.1769])!
    const multiFit = computeDotsFitTransform(
      [
        { cx: px, cy: py },
        { cx: nx, cy: ny },
      ],
      640,
      680,
      64,
      indiaBounds
    )
    expect(multiFit.k).toBeGreaterThan(1)
    expect(multiFit.k).toBeLessThanOrEqual(MAP_MAX_ZOOM)
  })

  it("adjusts graticule step, degree labels, scale bar, and label collisions as k grows", () => {
    expect(getGraticuleStep(1)).toBe(5)
    expect(getGraticuleStep(2.4)).toBe(5)
    expect(getGraticuleStep(2.5)).toBe(2)
    expect(getGraticuleStep(5.9)).toBe(2)
    expect(getGraticuleStep(6)).toBe(1)

    const statesFC = extractIndiaStates(indiaStatesTopology)
    const fit = computeViewFit(statesFC, "ALL", 640, 680, 18)

    const labels = computeGraticuleLabels(
      fit.projection,
      IDENTITY_TRANSFORM,
      5,
      640,
      680
    )
    expect(labels.latLabels.some((l) => l.text.endsWith("°N"))).toBe(true)
    expect(labels.lonLabels.some((l) => l.text.endsWith("°E"))).toBe(true)

    const sb1 = computeScaleBar(fit.projection, IDENTITY_TRANSFORM, 640, 680)
    const sb4 = computeScaleBar(fit.projection, { k: 4, x: -600, y: -600 }, 640, 680)
    expect(sb1).not.toBeNull()
    expect(sb4).not.toBeNull()
    expect(sb1!.km).toBeGreaterThan(sb4!.km)

    // As k grows, clustered dots spread apart so more top-ranked labels fit without collision
    const clustered = [
      { districtId: 1, name: "Gurugram", postings: 2200, baseX: 220, baseY: 180 },
      { districtId: 2, name: "Faridabad", postings: 1100, baseX: 228, baseY: 182 },
      { districtId: 3, name: "Gautam Buddha Nagar", postings: 2000, baseX: 233, baseY: 179 },
    ]
    const atK1 = selectVisibleLabels(
      clustered.map((c) => ({
        districtId: c.districtId,
        name: c.name,
        postings: c.postings,
        x: c.baseX,
        y: c.baseY,
        radius: 10,
      })),
      null,
      640,
      680,
      5
    )
    const atK5 = selectVisibleLabels(
      clustered.map((c) => ({
        districtId: c.districtId,
        name: c.name,
        postings: c.postings,
        x: c.baseX * 5 - 800,
        y: c.baseY * 5 - 600,
        radius: 10,
      })),
      null,
      640,
      680,
      clustered.length
    )
    expect(atK5.length).toBeGreaterThan(atK1.length)
  })

  it("matches districts by query and enforces drag threshold and Ctrl/Cmd wheel gating", () => {
    const sample = [
      { districtId: 1, name: "Pune", state: "Maharashtra", postings: 2100 },
      { districtId: 2, name: "Nagpur", state: "Maharashtra", postings: 1100 },
      { districtId: 3, name: "Bengaluru Urban", state: "Karnataka", postings: 2400 },
    ]

    expect(filterDistrictsByQuery(sample, "ALL", "Mah").map((d) => d.name)).toEqual([
      "Pune",
      "Nagpur",
    ])
    expect(filterDistrictsByQuery(sample, "Karnataka", "Mah")).toHaveLength(0)
    expect(filterDistrictsByQuery(sample, "ALL", "Bengaluru")).toHaveLength(1)

    expect(isDragGesture(10, 10, 13, 12)).toBe(false)
    expect(isDragGesture(10, 10, 14, 10)).toBe(false)
    expect(isDragGesture(10, 10, 15, 10)).toBe(true)

    expect(shouldHandleWheelZoom({ ctrlKey: false, metaKey: false })).toBe(false)
    expect(shouldHandleWheelZoom({ ctrlKey: true, metaKey: false })).toBe(true)
    expect(shouldHandleWheelZoom({ ctrlKey: false, metaKey: true })).toBe(true)
  })

  it("enforces isFiniteTransform guards, pads zero/tiny boxes to >= 2 deg (k <= 5), and parses detail TopoJSON", () => {
    expect(isFiniteTransform(IDENTITY_TRANSFORM)).toBe(true)
    expect(isFiniteTransform({ k: NaN, x: 0, y: 0 })).toBe(false)
    expect(isFiniteTransform({ k: 0, x: 0, y: 0 })).toBe(false)
    expect(isFiniteTransform({ k: 2, x: Infinity, y: 0 })).toBe(false)
    expect(isFiniteTransform(null)).toBe(false)

    const col = extractIndiaStates(indiaStatesTopology)
    const fit = computeViewFit(col, "ALL", 640, 680, 18)
    const bounds = geoPath(fit.projection).bounds(col) as MapBounds

    // Zero-span box must still return finite k <= 5
    const zeroFit = computeFitBoundsTransform(
      [
        [300, 320],
        [300, 320],
      ],
      640,
      680,
      64,
      bounds
    )
    expect(isFiniteTransform(zeroFit)).toBe(true)
    expect(zeroFit.k).toBeLessThanOrEqual(MAP_SINGLE_SEARCH_ZOOM)

    // Tight two-dot cluster (~4 px apart < 2 deg) caps k <= 5
    const tightCluster = computeDotsFitTransform(
      [
        { cx: 290, cy: 480 },
        { cx: 294, cy: 482 },
      ],
      640,
      680,
      64,
      bounds,
      fit.projection
    )
    expect(isFiniteTransform(tightCluster)).toBe(true)
    expect(tightCluster.k).toBeLessThanOrEqual(MAP_SINGLE_SEARCH_ZOOM)

    // Non-finite inputs return finite fallback
    expect(
      isFiniteTransform(
        computeFitBoundsTransform(
          [
            [NaN, 0],
            [100, 100],
          ],
          640,
          680,
          36,
          bounds
        )
      )
    ).toBe(true)
    expect(
      isFiniteTransform(
        clampTransform({ k: NaN, x: Infinity, y: -Infinity }, bounds, 0, 0)
      )
    ).toBe(true)

    // Detailed 0.3km TopoJSON loads all states covered by the coarse file
    const detailStates = extractIndiaStates(indiaStatesDetailTopology)
    const detailMeshes = extractIndiaStateMeshes(indiaStatesDetailTopology)
    expect(detailStates.features.length).toBe(col.features.length)
    expect(detailMeshes.interior.coordinates.length).toBeGreaterThan(0)
  })

  it("renders IndiaMap cleanly via SSR across national and zoomed views without NaN or Infinity", () => {
    const sampleDistricts = DISTRICT_CENTROIDS.map((c, idx) => ({
      districtId: idx + 1,
      name: c.name,
      state: c.state,
      postings: 2400 - idx * 50,
    }))
    const allStates = Array.from(new Set(sampleDistricts.map((d) => d.state))).sort()

    const renderMap = (opts: { selectedState: string; searchQuery: string }) => {
      const filtered = filterDistrictsByQuery(
        sampleDistricts,
        opts.selectedState,
        opts.searchQuery
      )
      const total = filtered.reduce((acc, d) => acc + d.postings, 0)
      const html = renderToString(
        React.createElement(IndiaMap, {
          districts: filtered,
          monitoredStates: allStates,
          maxPostings: 2400,
          selectedState: opts.selectedState,
          searchQuery: opts.searchQuery,
          onSelectState: () => {},
          onSelectDistrict: () => {},
          totalPostingsInScope: total,
          availableMonths: ["2025-04", "2026-08", "2026-09"],
          defaultFromDate: "2025-04",
          defaultToDate: "2026-09",
        })
      )
      return { html, filtered }
    }

    const extractTransform = (html: string) => {
      const m = /transform="translate\(([^,]+),\s*([^)]+)\)\s*scale\(([^)]+)\)"/.exec(
        html
      )
      expect(m).not.toBeNull()
      const x = Number(m![1])
      const y = Number(m![2])
      const k = Number(m![3])
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(y)).toBe(true)
      expect(Number.isFinite(k)).toBe(true)
      return { x, y, k }
    }

    const countDotButtons = (html: string) =>
      (html.match(/role="button"/g) || []).length

    const scenarios = [
      { label: "national", selectedState: "ALL", searchQuery: "", minK: 1, maxK: 1.01, expectedFocusOutlines: 0 },
      { label: "Karnataka", selectedState: "Karnataka", searchQuery: "", minK: 1.2, maxK: MAP_MAX_ZOOM, expectedFocusOutlines: 1 },
      { label: "search karnatak", selectedState: "ALL", searchQuery: "karnatak", minK: 1.2, maxK: MAP_MAX_ZOOM, expectedFocusOutlines: 1 },
      { label: "search ma", selectedState: "ALL", searchQuery: "ma", minK: 1.05, maxK: MAP_MAX_ZOOM, expectedFocusOutlines: 0 },
      { label: "search bengaluru", selectedState: "ALL", searchQuery: "bengaluru", minK: 2, maxK: MAP_SINGLE_SEARCH_ZOOM, expectedFocusOutlines: 1 },
      { label: "West Bengal", selectedState: "West Bengal", searchQuery: "", minK: 1.2, maxK: MAP_MAX_ZOOM, expectedFocusOutlines: 1 },
    ]

    for (const s of scenarios) {
      const { html, filtered } = renderMap(s)
      expect(html).not.toContain("NaN")
      expect(html).not.toContain("Infinity")
      // Has non-empty land/border <path d="...">
      expect(html).toMatch(/<path[^>]*d="M[^"]{20,}"/)
      // Exact expected dot count (accounting for distinct centroid matches)
      expect(countDotButtons(html)).toBe(filtered.length)
      // Transform is finite and in expected zoom range
      const t = extractTransform(html)
      expect(t.k).toBeGreaterThanOrEqual(s.minK)
      expect(t.k).toBeLessThanOrEqual(s.maxK)
      // Focus-state 2px deep-blue outline <path> renders for both State filter & narrow search
      const outlineCount = (
        html.match(/<path[^>]*stroke="#1e40af"[^>]*stroke-width="2"/g) || []
      ).length
      expect(outlineCount).toBe(s.expectedFocusOutlines)
      // Unified map filter UI (FIND OR FILTER combobox + native State/From/To selects + All India chip)
      expect(html).toContain('role="combobox"')
      expect(html).toContain("FIND OR FILTER")
      expect(html).toContain("All India")
      expect(html).not.toMatch(/>0<\/text>/)
    }
  })

  it("derives focus states and zoom-adaptive interior/exterior border widths", () => {
    const sample = [
      { name: "Bengaluru Urban", state: "Karnataka" },
      { name: "Mysuru", state: "Karnataka" },
      { name: "Pune", state: "Maharashtra" },
      { name: "Nagpur", state: "Maharashtra" },
      { name: "Chennai", state: "Tamil Nadu" },
      { name: "Kochi", state: "Kerala" },
      { name: "Jaipur", state: "Rajasthan" },
      { name: "Guwahati", state: "Assam" },
    ]

    // State filter only
    expect(computeFocusStates("Karnataka", "", sample)).toEqual(["Karnataka"])
    expect(computeFocusStates("ALL", "", sample)).toEqual([])

    // Search matching 1 state
    expect(computeFocusStates("ALL", "karnatak", sample)).toEqual(["Karnataka"])
    expect(computeFocusStates("ALL", "bengaluru", sample)).toEqual(["Karnataka"])

    // Search matching 2 states ("k" -> Karnataka + Kerala)
    expect(computeFocusStates("ALL", "k", sample).sort()).toEqual([
      "Karnataka",
      "Kerala",
    ])

    // Search matching >= 5 states ("a" hits Karnataka, Maharashtra, Tamil Nadu, Kerala, Rajasthan, Assam) -> none from search
    expect(computeFocusStates("ALL", "a", sample)).toEqual([])
    expect(computeFocusStates("Maharashtra", "a", sample)).toEqual(["Maharashtra"])

    // No match -> empty
    expect(computeFocusStates("ALL", "zzzz", sample)).toEqual([])

    // Interior border stroke widths adapt across k < 2, 2..4, > 4; exterior stays 1.5-2 px
    expect(getBorderStrokeWidths(1)).toEqual({ interior: 0.75, exterior: 1.5 })
    expect(getBorderStrokeWidths(3)).toEqual({ interior: 1.25, exterior: 1.75 })
    expect(getBorderStrokeWidths(5)).toEqual({ interior: 1.5, exterior: 1.75 })
  })

  it("fits Rajasthan and single-dot targets inside arbitrary panel aspect ratios without clipping", () => {
    const statesFC = extractIndiaStates(indiaStatesTopology)
    const rajasthan = statesFC.features.find(
      (f) => f.properties.ST_NM === "Rajasthan"
    )!
    expect(rajasthan).toBeDefined()

    const panelCases = [
      { label: "compact square 270x280", width: 270, height: 280 },
      { label: "desktop panel 700x500", width: 700, height: 500 },
      { label: "wide strip 800x300", width: 800, height: 300 },
      { label: "tall column 300x700", width: 300, height: 700 },
      { label: "mobile 343x367", width: 343, height: 367 },
    ]

    for (const c of panelCases) {
      const nat = computeViewFit(statesFC, "ALL", c.width, c.height, 18)
      const pathGen = geoPath(nat.projection)
      const indiaBounds = pathGen.bounds(statesFC) as MapBounds
      const rajBounds = pathGen.bounds(rajasthan) as MapBounds
      const statePad = computePanelStatePadding(c.width, c.height)

      const fit = computeFitBoundsForPanel(
        rajBounds,
        c.width,
        c.height,
        statePad,
        indiaBounds
      )
      expect(isFiniteTransform(fit)).toBe(true)
      expect(fit.k).toBeGreaterThan(1)

      // Transformed Rajasthan vertices stay completely inside [0..width, 0..height]
      const screenLeft = fit.k * rajBounds[0][0] + fit.x
      const screenRight = fit.k * rajBounds[1][0] + fit.x
      const screenTop = fit.k * rajBounds[0][1] + fit.y
      const screenBottom = fit.k * rajBounds[1][1] + fit.y
      expect(screenLeft).toBeGreaterThanOrEqual(-0.5)
      expect(screenRight).toBeLessThanOrEqual(c.width + 0.5)
      expect(screenTop).toBeGreaterThanOrEqual(-0.5)
      expect(screenBottom).toBeLessThanOrEqual(c.height + 0.5)

      // Screen centre of Rajasthan matches panel centre cleanly
      expect((screenLeft + screenRight) / 2).toBeCloseTo(c.width / 2, 1)
      expect((screenTop + screenBottom) / 2).toBeCloseTo(c.height / 2, 1)

      // Single dot (Jaipur) stays centered and capped at MAP_SINGLE_SEARCH_ZOOM (5)
      const [jx, jy] = nat.projection([75.7873, 26.9124])!
      const singleFit = computeDotsFitTransform(
        [{ cx: jx, cy: jy }],
        c.width,
        c.height,
        computePanelDotsPadding(c.width, c.height),
        indiaBounds,
        nat.projection
      )
      expect(isFiniteTransform(singleFit)).toBe(true)
      expect(singleFit.k).toBeLessThanOrEqual(MAP_SINGLE_SEARCH_ZOOM)
      expect(singleFit.k * jx + singleFit.x).toBeCloseTo(c.width / 2, 1)
      expect(singleFit.k * jy + singleFit.y).toBeCloseTo(c.height / 2, 1)
    }

    // Degenerate 0x0 panel returns finite identity without throwing
    expect(
      computeFitBoundsForPanel(
        [
          [10, 10],
          [100, 100],
        ],
        0,
        0,
        36,
        [
          [0, 0],
          [640, 680],
        ]
      )
    ).toEqual(IDENTITY_TRANSFORM)
    expect(
      computeDotsFitTransform(
        [{ cx: 200, cy: 200 }],
        0,
        0,
        64,
        [
          [0, 0],
          [640, 680],
        ]
      )
    ).toEqual(IDENTITY_TRANSFORM)
  })

  it("preserves manual camera world centre & scale on resize and evaluates sticky breakpoint rules", () => {
    const statesFC = extractIndiaStates(indiaStatesTopology)
    const oldNat = computeViewFit(statesFC, "ALL", 700, 500, 18)
    const newNat = computeViewFit(statesFC, "ALL", 343, 367, 18)
    const newBounds = geoPath(newNat.projection).bounds(statesFC) as MapBounds

    // User manually zoomed onto Jaipur (75.7873 E, 26.9124 N) in the 700x500 panel
    const [jxOld, jyOld] = oldNat.projection([75.7873, 26.9124])!
    const manualK = 3
    const prevManual = {
      k: manualK,
      x: 700 / 2 - manualK * jxOld,
      y: 500 / 2 - manualK * jyOld,
    }

    const resized = preserveManualCameraOnResize({
      prevTransform: prevManual,
      prevProjection: oldNat.projection,
      nextProjection: newNat.projection,
      nextIndiaBounds: newBounds,
      prevWidth: 700,
      prevHeight: 500,
      nextWidth: 343,
      nextHeight: 367,
    })

    expect(isFiniteTransform(resized)).toBe(true)
    const [jxNew, jyNew] = newNat.projection([75.7873, 26.9124])!
    expect(resized.k * jxNew + resized.x).toBeCloseTo(343 / 2, 1)
    expect(resized.k * jyNew + resized.y).toBeCloseTo(367 / 2, 1)

    // 0x0 target preserves previous manual transform safely
    expect(
      preserveManualCameraOnResize({
        prevTransform: prevManual,
        prevProjection: oldNat.projection,
        nextProjection: newNat.projection,
        nextIndiaBounds: newBounds,
        prevWidth: 700,
        prevHeight: 500,
        nextWidth: 0,
        nextHeight: 0,
      })
    ).toEqual(prevManual)

    // Sticky rules: >= 1024px wide AND >= 700px high
    expect(shouldMapColumnBeSticky(1440, 900)).toBe(true)
    expect(shouldMapColumnBeSticky(1366, 768)).toBe(true)
    expect(shouldMapColumnBeSticky(1024, 700)).toBe(true)
    expect(shouldMapColumnBeSticky(1024, 699)).toBe(false)
    expect(shouldMapColumnBeSticky(1023, 900)).toBe(false)
    expect(shouldMapColumnBeSticky(768, 1024)).toBe(false)
    expect(shouldMapColumnBeSticky(375, 667)).toBe(false)
  })

  it("renders extracted filter bar above split map canvas cleanly via SSR", () => {
    const sampleDistricts = DISTRICT_CENTROIDS.slice(0, 4).map((d, idx) => ({
      districtId: idx + 1,
      name: d.name,
      state: d.state,
      postings: 1000 - idx * 150,
    }))
    const barHtml = renderToString(
      React.createElement(GeographicMapFilterBar, {
        districts: sampleDistricts,
        filteredDistricts: sampleDistricts,
        monitoredStates: Array.from(new Set(sampleDistricts.map((d) => d.state))),
        selectedState: "Rajasthan",
        searchQuery: "",
        availableMonths: ["2025-04", "2026-09"],
        defaultFromDate: "2025-04",
        defaultToDate: "2026-09",
      })
    )
    expect(barHtml).toContain("FIND OR FILTER")
    expect(barHtml).toContain("All India")
    expect(barHtml).toContain("Clear filters")

    const mapHtml = renderToString(
      React.createElement(IndiaMap, {
        showFilterBar: false,
        districts: sampleDistricts,
        monitoredStates: Array.from(new Set(sampleDistricts.map((d) => d.state))),
        selectedState: "ALL",
        onSelectDistrict: () => {},
        totalPostingsInScope: 3100,
      })
    )
    expect(mapHtml).not.toContain('role="combobox"')
    expect(mapHtml).toContain('aria-label="Zoom in"')
    expect(mapHtml).toContain('aria-label="Reset map view"')
    expect(mapHtml).toContain("geo-map-panel-height")
  })
})
