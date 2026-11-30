import { geoMercator, type GeoProjection } from "d3-geo"
import { feature, mesh } from "topojson-client"
import type { Topology, GeometryCollection } from "topojson-specification"
import type { Feature, FeatureCollection, Geometry, MultiLineString } from "geojson"
import { isLowSample } from "../demand-api"
import { resolveTopoStateName } from "./district-centroids"

export interface IndiaStateProperties {
  ST_NM: string
}

export type IndiaStateFeature = Feature<Geometry, IndiaStateProperties>
export type IndiaStateCollection = FeatureCollection<Geometry, IndiaStateProperties>

export const MAP_DEFAULT_MIN_RADIUS = 3
export const MAP_DEFAULT_MAX_RADIUS = 14
export const MAP_LOW_SAMPLE_MIN_RADIUS = 6
export const MAP_MIN_HIT_RADIUS = 12
export const MAP_MIN_ZOOM = 1
export const MAP_MAX_ZOOM = 10
export const MAP_DRAG_THRESHOLD_PX = 4
export const MAP_SINGLE_SEARCH_ZOOM = 5

export interface MapTransform {
  k: number
  x: number
  y: number
}

export const IDENTITY_TRANSFORM: Readonly<MapTransform> = { k: 1, x: 0, y: 0 }

export type MapBounds = [[number, number], [number, number]]

export const MAP_DEFAULT_MIN_SPAN_PX = 40

/**
 * Runtime safety guard ensuring a viewport transform contains finite numeric
 * scale (> 0) and translation coordinates. Prevents NaN/Infinity from entering state.
 */
export function isFiniteTransform(
  transform: MapTransform | null | undefined
): transform is MapTransform {
  return Boolean(
    transform &&
      Number.isFinite(transform.k) &&
      transform.k > 0 &&
      Number.isFinite(transform.x) &&
      Number.isFinite(transform.y)
  )
}

/**
 * Computes the projected pixel span corresponding to at least 2 degrees of
 * longitude and latitude near the target projected point.
 */
export function computeTwoDegreeMinSpanPx(
  projection: GeoProjection | null | undefined,
  centerWorld?: [number, number]
): { minSpanX: number; minSpanY: number } {
  if (!projection || !projection.invert) {
    return { minSpanX: MAP_DEFAULT_MIN_SPAN_PX, minSpanY: MAP_DEFAULT_MIN_SPAN_PX }
  }
  const inv = centerWorld ? projection.invert(centerWorld) : null
  const lon = inv && Number.isFinite(inv[0]) ? inv[0] : 79
  const lat = inv && Number.isFinite(inv[1]) ? inv[1] : 21
  const sw = projection([lon - 1, lat - 1])
  const ne = projection([lon + 1, lat + 1])
  if (!sw || !ne) {
    return { minSpanX: MAP_DEFAULT_MIN_SPAN_PX, minSpanY: MAP_DEFAULT_MIN_SPAN_PX }
  }
  const spanX = Math.abs(ne[0] - sw[0])
  const spanY = Math.abs(ne[1] - sw[1])
  return {
    minSpanX: Number.isFinite(spanX) && spanX > 8 ? spanX : MAP_DEFAULT_MIN_SPAN_PX,
    minSpanY: Number.isFinite(spanY) && spanY > 8 ? spanY : MAP_DEFAULT_MIN_SPAN_PX,
  }
}

/**
 * Extracts the 36 Indian state/UT GeoJSON features from the bundled TopoJSON object.
 */
export function extractIndiaStates(topology: unknown): IndiaStateCollection {
  const topo = topology as Topology<{
    dm_states_Admin2: GeometryCollection<IndiaStateProperties>
  }>
  return feature(topo, topo.objects.dm_states_Admin2) as IndiaStateCollection
}

/**
 * Extracts separate interior (a !== b) and exterior (a === b) state boundary meshes
 * so interior borders and India's outer border can be styled at distinct weights.
 */
export function extractIndiaStateMeshes(topology: unknown): {
  interior: MultiLineString
  exterior: MultiLineString
} {
  const topo = topology as Topology<{
    dm_states_Admin2: GeometryCollection<IndiaStateProperties>
  }>
  const obj = topo.objects.dm_states_Admin2
  return {
    interior: mesh(topo, obj, (a, b) => a !== b),
    exterior: mesh(topo, obj, (a, b) => a === b),
  }
}

/**
 * Area-proportional dot radius (sqrt scale) clamped to [minRadius, maxRadius].
 * Returns 0 when postings are missing, NaN, or <= 0 (or maxPostings <= 0).
 */
export function computeDotRadius(
  postings: number | null | undefined,
  maxPostings: number,
  minRadius: number = MAP_DEFAULT_MIN_RADIUS,
  maxRadius: number = MAP_DEFAULT_MAX_RADIUS
): number {
  if (
    postings === null ||
    postings === undefined ||
    !Number.isFinite(postings) ||
    postings <= 0 ||
    !Number.isFinite(maxPostings) ||
    maxPostings <= 0
  ) {
    return 0
  }
  const scaled = Math.sqrt(postings / maxPostings) * maxRadius
  return Math.max(minRadius, Math.min(maxRadius, scaled))
}

/**
 * Sorts districts descending by postings, with stable alphabetical tie-break by name.
 * Drawing in this order renders larger dots first so smaller dots sit on top.
 */
export function sortDistrictsForDraw<
  T extends { name: string; postings: number }
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (b.postings !== a.postings) return b.postings - a.postings
    return a.name.localeCompare(b.name, "en")
  })
}

export function isLowSampleDistrictDot(postings: number): boolean {
  return isLowSample(postings)
}

/**
 * Drawn screen radius for a district dot. Low-sample rings use at least 6 px
 * so they remain unmistakably readable as hollow dashed rings.
 */
export function computeDrawnDotRadius(
  postings: number,
  maxPostings: number
): number {
  const base = Math.max(
    MAP_DEFAULT_MIN_RADIUS,
    computeDotRadius(postings, maxPostings)
  )
  return isLowSampleDistrictDot(postings)
    ? Math.max(MAP_LOW_SAMPLE_MIN_RADIUS, base)
    : base
}

export interface MapViewFit {
  projection: GeoProjection
  scale: number
  translate: [number, number]
  isStateZoom: boolean
  matchedStateName: string | null
}

/**
 * Computes an SSR-safe Mercator fit either for all of India or zoomed to a selected state.
 */
export function computeViewFit(
  statesCollection: IndiaStateCollection,
  selectedState: string | null | undefined,
  width: number,
  height: number,
  padding: number = 18
): MapViewFit {
  const topoName =
    selectedState && selectedState !== "ALL"
      ? resolveTopoStateName(selectedState) ?? selectedState
      : null

  const stateFeature = topoName
    ? statesCollection.features.find(
        (f) => f.properties.ST_NM.toLowerCase() === topoName.toLowerCase()
      ) ?? null
    : null

  const target = stateFeature ?? statesCollection
  const pad = stateFeature ? Math.max(padding + 10, 28) : padding
  const projection = geoMercator().fitExtent(
    [
      [pad, pad],
      [Math.max(pad + 10, width - pad), Math.max(pad + 10, height - pad)],
    ],
    target
  )

  return {
    projection,
    scale: projection.scale(),
    translate: projection.translate() as [number, number],
    isStateZoom: Boolean(stateFeature),
    matchedStateName: stateFeature ? stateFeature.properties.ST_NM : null,
  }
}

export function clampZoom(
  k: number,
  minZoom: number = MAP_MIN_ZOOM,
  maxZoom: number = MAP_MAX_ZOOM
): number {
  if (!Number.isFinite(k)) return minZoom
  return Math.max(minZoom, Math.min(maxZoom, k))
}

/**
 * Clamps pan translation so the India extent can never leave the viewport entirely.
 */
export function clampTransform(
  transform: MapTransform,
  indiaBounds: MapBounds,
  width: number,
  height: number
): MapTransform {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return IDENTITY_TRANSFORM
  }
  const [[bx0, by0], [bx1, by1]] = indiaBounds
  if (
    !Number.isFinite(bx0) ||
    !Number.isFinite(by0) ||
    !Number.isFinite(bx1) ||
    !Number.isFinite(by1)
  ) {
    return IDENTITY_TRANSFORM
  }
  const k = clampZoom(transform.k)
  const indiaW = Math.max(1, bx1 - bx0)
  const indiaH = Math.max(1, by1 - by0)

  const visibleX = Math.min(width * 0.3, indiaW * k * 0.4)
  const visibleY = Math.min(height * 0.3, indiaH * k * 0.4)

  const minX = visibleX - k * bx1
  const maxX = width - visibleX - k * bx0
  const minY = visibleY - k * by1
  const maxY = height - visibleY - k * by0

  const rawX = Number.isFinite(transform.x) ? transform.x : 0
  const rawY = Number.isFinite(transform.y) ? transform.y : 0

  const clamped: MapTransform = {
    k,
    x: Math.max(Math.min(minX, maxX), Math.min(Math.max(minX, maxX), rawX)),
    y: Math.max(Math.min(minY, maxY), Math.min(Math.max(minY, maxY), rawY)),
  }
  return isFiniteTransform(clamped) ? clamped : IDENTITY_TRANSFORM
}

/**
 * Zooms to `targetK` while keeping the viewport point `(focalX, focalY)` fixed
 * over the same national-projection point.
 */
export function zoomAroundPoint(
  current: MapTransform,
  targetK: number,
  focalX: number,
  focalY: number,
  indiaBounds: MapBounds,
  width: number,
  height: number
): MapTransform {
  const safeCurrent = isFiniteTransform(current) ? current : IDENTITY_TRANSFORM
  const safeFocalX = Number.isFinite(focalX) ? focalX : width / 2
  const safeFocalY = Number.isFinite(focalY) ? focalY : height / 2
  const safeCurrentK = clampZoom(safeCurrent.k)
  const nextK = clampZoom(targetK)
  const worldX = (safeFocalX - safeCurrent.x) / safeCurrentK
  const worldY = (safeFocalY - safeCurrent.y) / safeCurrentK
  const nextX = safeFocalX - worldX * nextK
  const nextY = safeFocalY - worldY * nextK
  return clampTransform({ k: nextK, x: nextX, y: nextY }, indiaBounds, width, height)
}

export interface FitBoundsOptions {
  maxZoom?: number
  minSpanX?: number
  minSpanY?: number
  smallSpanMaxZoom?: number
}

/**
 * Computes a `{ k, x, y }` transform in national SVG coordinates that frames
 * the given bounding box inside the viewport with padding.
 * Boxes with zero or tiny span are padded to at least `minSpanX` / `minSpanY`
 * (representing >= 2 deg of lat/lon) and capped at `smallSpanMaxZoom` (5).
 */
export function computeFitBoundsTransform(
  targetBounds: MapBounds,
  width: number,
  height: number,
  padding: number,
  indiaBounds: MapBounds,
  maxZoomOrOptions: number | FitBoundsOptions = MAP_MAX_ZOOM
): MapTransform {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return IDENTITY_TRANSFORM
  }
  const [[rawX0, rawY0], [rawX1, rawY1]] = targetBounds
  if (
    !Number.isFinite(rawX0) ||
    !Number.isFinite(rawY0) ||
    !Number.isFinite(rawX1) ||
    !Number.isFinite(rawY1)
  ) {
    return IDENTITY_TRANSFORM
  }

  const opts: FitBoundsOptions =
    typeof maxZoomOrOptions === "number"
      ? { maxZoom: maxZoomOrOptions }
      : maxZoomOrOptions
  const maxZoom = opts.maxZoom ?? MAP_MAX_ZOOM
  const minSpanX = Math.max(1, opts.minSpanX ?? MAP_DEFAULT_MIN_SPAN_PX)
  const minSpanY = Math.max(1, opts.minSpanY ?? MAP_DEFAULT_MIN_SPAN_PX)
  const smallSpanMaxZoom = opts.smallSpanMaxZoom ?? MAP_SINGLE_SEARCH_ZOOM

  const x0 = Math.min(rawX0, rawX1)
  const x1 = Math.max(rawX0, rawX1)
  const y0 = Math.min(rawY0, rawY1)
  const y1 = Math.max(rawY0, rawY1)

  const rawDx = x1 - x0
  const rawDy = y1 - y0
  const isTinyExtent = rawDx < minSpanX && rawDy < minSpanY

  const paddedDx = Math.max(rawDx, minSpanX)
  const paddedDy = Math.max(rawDy, minSpanY)

  const safePad = Number.isFinite(padding) ? Math.max(0, padding) : 0
  const availW = Math.max(20, width - safePad * 2)
  const availH = Math.max(20, height - safePad * 2)

  const effectiveMaxK = isTinyExtent ? Math.min(maxZoom, smallSpanMaxZoom) : maxZoom
  const rawK = Math.min(effectiveMaxK, availW / paddedDx, availH / paddedDy)
  const k = clampZoom(rawK, MAP_MIN_ZOOM, effectiveMaxK)

  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const x = width / 2 - k * cx
  const y = height / 2 - k * cy

  return clampTransform({ k, x, y }, indiaBounds, width, height)
}

/**
 * Computes a transform framing a set of projected dots `(cx, cy)`.
 * Pads single matches and tight clusters to at least ~2 deg of lat/lon and caps k at 5.
 */
export function computeDotsFitTransform(
  points: readonly { cx: number; cy: number }[],
  width: number,
  height: number,
  padding: number,
  indiaBounds: MapBounds,
  projection?: GeoProjection | null
): MapTransform {
  const valid = points.filter(
    (pt) => Number.isFinite(pt.cx) && Number.isFinite(pt.cy)
  )
  if (valid.length === 0) return IDENTITY_TRANSFORM

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const pt of valid) {
    if (pt.cx < minX) minX = pt.cx
    if (pt.cy < minY) minY = pt.cy
    if (pt.cx > maxX) maxX = pt.cx
    if (pt.cy > maxY) maxY = pt.cy
  }

  const centerWorld: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2]
  const { minSpanX, minSpanY } = computeTwoDegreeMinSpanPx(projection, centerWorld)

  return computeFitBoundsForPanel(
    [
      [minX, minY],
      [maxX, maxY],
    ],
    width,
    height,
    padding,
    indiaBounds,
    {
      maxZoom: valid.length === 1 ? MAP_SINGLE_SEARCH_ZOOM : MAP_MAX_ZOOM,
      minSpanX,
      minSpanY,
      smallSpanMaxZoom: MAP_SINGLE_SEARCH_ZOOM,
    }
  )
}

/**
 * Pans the current transform minimally if a keyboard-focused dot lies outside
 * the visible padded viewport.
 */
export function panToKeepPointVisible(
  current: MapTransform,
  px: number,
  py: number,
  width: number,
  height: number,
  indiaBounds: MapBounds,
  padding: number = 48
): MapTransform {
  const sx = current.k * px + current.x
  const sy = current.k * py + current.y
  let dx = 0
  let dy = 0
  if (sx < padding) dx = padding - sx
  else if (sx > width - padding) dx = width - padding - sx

  if (sy < padding) dy = padding - sy
  else if (sy > height - padding) dy = height - padding - sy

  if (dx === 0 && dy === 0) return current
  return clampTransform(
    { k: current.k, x: current.x + dx, y: current.y + dy },
    indiaBounds,
    width,
    height
  )
}

/**
 * Returns true if pointer travel exceeds the click-vs-drag threshold (default 4 px).
 */
export function isDragGesture(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  thresholdPx: number = MAP_DRAG_THRESHOLD_PX
): boolean {
  return Math.hypot(endX - startX, endY - startY) > thresholdPx
}

/**
 * Wheel zoom only triggers when Ctrl or Cmd (meta) is held; plain scroll scrolls the page.
 */
export function shouldHandleWheelZoom(event: {
  ctrlKey?: boolean
  metaKey?: boolean
}): boolean {
  return Boolean(event.ctrlKey || event.metaKey)
}

/**
 * Graticule degree step by zoom level: 5 deg (< 2.5), 2 deg (2.5 to < 6), 1 deg (>= 6).
 */
export function getGraticuleStep(k: number): number {
  if (k >= 6) return 1
  if (k >= 2.5) return 2
  return 5
}

export interface GraticuleLabel {
  key: string
  text: string
  x: number
  y: number
}

/**
 * Computes edge-aligned degree labels ("20°N", "80°E") in screen SVG coordinates
 * using the axis-aligned properties of the Mercator projection.
 */
export function computeGraticuleLabels(
  projection: GeoProjection,
  transform: MapTransform,
  step: number,
  width: number,
  height: number
): { lonLabels: GraticuleLabel[]; latLabels: GraticuleLabel[] } {
  const lonLabels: GraticuleLabel[] = []
  const latLabels: GraticuleLabel[] = []

  for (let lon = 65; lon <= 100; lon += step) {
    const pt = projection([lon, 20])
    if (!pt) continue
    const sx = transform.k * pt[0] + transform.x
    if (sx >= 44 && sx <= width - 28) {
      lonLabels.push({
        key: `lon-${lon}`,
        text: `${lon}°E`,
        x: sx,
        y: height - 8,
      })
    }
  }

  for (let lat = 5; lat <= 40; lat += step) {
    const pt = projection([82, lat])
    if (!pt) continue
    const sy = transform.k * pt[1] + transform.y
    if (sy >= 22 && sy <= height - 26) {
      latLabels.push({
        key: `lat-${lat}`,
        text: `${lat}°N`,
        x: 6,
        y: sy - 3,
      })
    }
  }

  return { lonLabels, latLabels }
}

const NICE_SCALE_KM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]

export interface ScaleBarInfo {
  km: number
  widthPx: number
  label: string
}

/**
 * Computes a rounded cartographic scale bar in km for the current Mercator zoom k.
 */
export function computeScaleBar(
  projection: GeoProjection,
  transform: MapTransform,
  width: number,
  height: number,
  targetWidthPx: number = 84
): ScaleBarInfo | null {
  const centerWorldX = (width / 2 - transform.x) / transform.k
  const centerWorldY = (height / 2 - transform.y) / transform.k
  const inv = projection.invert?.([centerWorldX, centerWorldY])
  const centerLat = inv && Number.isFinite(inv[1]) ? inv[1] : 22
  const clampedLat = Math.max(-60, Math.min(60, centerLat))
  const cosLat = Math.cos((clampedLat * Math.PI) / 180)
  const projScale = projection.scale()
  if (!Number.isFinite(projScale) || projScale <= 0) return null

  const kmPerPx = (6371 * cosLat) / (projScale * transform.k)
  if (!Number.isFinite(kmPerPx) || kmPerPx <= 0) return null

  const idealKm = targetWidthPx * kmPerPx
  let bestKm = NICE_SCALE_KM[0]
  let bestDiff = Infinity
  for (const stepKm of NICE_SCALE_KM) {
    const diff = Math.abs(stepKm - idealKm)
    if (diff < bestDiff) {
      bestDiff = diff
      bestKm = stepKm
    }
  }

  return {
    km: bestKm,
    widthPx: bestKm / kmPerPx,
    label: `${bestKm} km`,
  }
}

/**
 * Pure filter matching district name or state substring and optional state dropdown.
 */
export function filterDistrictsByQuery<
  T extends { name: string; state: string; postings: number }
>(
  districts: readonly T[],
  selectedState: string,
  searchQuery: string
): T[] {
  const query = searchQuery.trim().toLowerCase()
  return districts
    .filter((d) => {
      const matchesState = selectedState === "ALL" || d.state === selectedState
      const matchesQuery =
        !query ||
        d.name.toLowerCase().includes(query) ||
        d.state.toLowerCase().includes(query)
      return matchesState && matchesQuery
    })
    .sort((a, b) => {
      if (b.postings !== a.postings) return b.postings - a.postings
      return a.name.localeCompare(b.name, "en")
    })
}

export interface LabelCandidate {
  districtId: number
  name: string
  postings: number
  x: number
  y: number
  radius: number
}

export interface PlacedLabel {
  districtId: number
  name: string
  x: number
  y: number
  anchor: "start" | "end"
  box: { left: number; top: number; right: number; bottom: number }
}

function boxesOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number }
): boolean {
  return !(
    a.right < b.left ||
    a.left > b.right ||
    a.bottom < b.top ||
    a.top > b.bottom
  )
}

function buildLabelPlacement(
  candidate: LabelCandidate,
  svgWidth: number,
  svgHeight: number
): PlacedLabel {
  const charWidth = 6.2
  const labelWidth = Math.max(36, candidate.name.length * charWidth + 8)
  const labelHeight = 14
  const gap = candidate.radius + 5

  // Flip to left side if right-side label would clip past SVG edge
  const placeLeft = candidate.x + gap + labelWidth > svgWidth - 8
  const anchor: "start" | "end" = placeLeft ? "end" : "start"
  const x = placeLeft ? candidate.x - gap : candidate.x + gap
  const y = Math.max(14, Math.min(svgHeight - 8, candidate.y + 3))

  const left = placeLeft ? x - labelWidth : x
  const right = placeLeft ? x : x + labelWidth
  const top = y - labelHeight + 2
  const bottom = y + 3

  return {
    districtId: candidate.districtId,
    name: candidate.name,
    x,
    y,
    anchor,
    box: { left, top, right, bottom },
  }
}

/**
 * Selects visible direct labels: always shows the active (hovered/focused/selected)
 * district label, plus up to `topN` highest-posting districts whose labels do not
 * collide with any already-placed higher-priority label.
 */
export function selectVisibleLabels(
  candidatesDescending: readonly LabelCandidate[],
  activeDistrictId: number | null,
  svgWidth: number,
  svgHeight: number,
  topN: number = 5
): PlacedLabel[] {
  const placed: PlacedLabel[] = []

  // Active label always takes top priority and is guaranteed to render
  if (activeDistrictId !== null) {
    const active = candidatesDescending.find(
      (c) => c.districtId === activeDistrictId
    )
    if (active) {
      placed.push(buildLabelPlacement(active, svgWidth, svgHeight))
    }
  }

  const topCandidates = candidatesDescending.slice(0, topN)
  for (const cand of topCandidates) {
    if (cand.districtId === activeDistrictId) continue
    const placement = buildLabelPlacement(cand, svgWidth, svgHeight)
    const collides = placed.some((p) => boxesOverlap(p.box, placement.box))
    if (!collides) {
      placed.push(placement)
    }
  }

  return placed
}

export interface LegendTicks {
  min: number
  median: number
  max: number
}

/**
 * Computes real min, median, and max postings from the current filtered items.
 */
export function computeLegendTicks(
  items: readonly { postings: number }[]
): LegendTicks | null {
  if (items.length === 0) return null
  const sorted = [...items].map((i) => i.postings).sort((a, b) => a - b)
  const min = sorted[0]
  const max = sorted[sorted.length - 1]
  const mid = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]
      : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
  return { min, median, max }
}

/**
 * Derives "focus states" = the State filter state UNION the states of districts
 * matched by the search query when those matches span at most 3 states (otherwise none).
 * Never mutates the State filter itself.
 */
export function computeFocusStates(
  selectedState: string | null | undefined,
  searchQuery: string | null | undefined,
  districts: readonly { name: string; state: string }[]
): string[] {
  const result = new Set<string>()
  if (selectedState && selectedState !== "ALL") {
    result.add(selectedState)
  }

  const q = (searchQuery ?? "").trim().toLowerCase()
  if (q) {
    const matchedStates = new Set<string>()
    for (const d of districts) {
      if (
        d.name.toLowerCase().includes(q) ||
        d.state.toLowerCase().includes(q)
      ) {
        matchedStates.add(d.state)
      }
    }
    if (matchedStates.size >= 1 && matchedStates.size <= 3) {
      for (const st of matchedStates) {
        result.add(st)
      }
    }
  }

  return Array.from(result)
}

/**
 * Returns non-scaling border stroke widths tuned for zoom level k:
 * - interior state boundaries: 0.75 px (k < 2), 1.25 px (2 <= k <= 4), 1.5 px (k > 4)
 * - exterior national boundary: 1.5 px (k < 2), 1.75 px (k >= 2)
 */
export function getBorderStrokeWidths(k: number): {
  interior: number
  exterior: number
} {
  const safeK = Number.isFinite(k) && k > 0 ? k : 1
  if (safeK > 4) {
    return { interior: 1.5, exterior: 1.75 }
  }
  if (safeK >= 2) {
    return { interior: 1.25, exterior: 1.75 }
  }
  return { interior: 0.75, exterior: 1.5 }
}

/**
 * Computes responsive padding around fitted state polygons in CSS/SVG px
 * based on the rendered map panel size (caps at 36 px on desktop, ~22 px on compact panels).
 */
export function computePanelStatePadding(width: number, height: number): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return 36
  }
  return Math.max(16, Math.min(36, Math.round(Math.min(width, height) * 0.08)))
}

/**
 * Computes responsive padding around fitted district dot subsets in CSS/SVG px.
 */
export function computePanelDotsPadding(width: number, height: number): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return 64
  }
  return Math.max(24, Math.min(64, Math.round(Math.min(width, height) * 0.1)))
}

/**
 * Computes a fitted camera transform for `targetBounds` inside an arbitrary
 * `(panelWidth, panelHeight)` container, capping padding so narrow/short panels
 * retain generous usable space and returning `IDENTITY_TRANSFORM` on `0x0`.
 */
export function computeFitBoundsForPanel(
  targetBounds: MapBounds,
  panelWidth: number,
  panelHeight: number,
  paddingPx: number,
  indiaBounds: MapBounds,
  maxZoomOrOptions: number | FitBoundsOptions = MAP_MAX_ZOOM
): MapTransform {
  if (
    !Number.isFinite(panelWidth) ||
    panelWidth <= 0 ||
    !Number.isFinite(panelHeight) ||
    panelHeight <= 0
  ) {
    return IDENTITY_TRANSFORM
  }
  const safePad = Number.isFinite(paddingPx)
    ? Math.max(
        0,
        Math.min(paddingPx, Math.floor(Math.min(panelWidth, panelHeight) * 0.25))
      )
    : 0
  return computeFitBoundsTransform(
    targetBounds,
    panelWidth,
    panelHeight,
    safePad,
    indiaBounds,
    maxZoomOrOptions
  )
}

export interface PreserveManualResizeParams {
  prevTransform: MapTransform
  prevProjection: GeoProjection
  nextProjection: GeoProjection
  nextIndiaBounds: MapBounds
  prevWidth: number
  prevHeight: number
  nextWidth: number
  nextHeight: number
}

/**
 * Preserves the geographic world centre and screen-space scale when the map panel
 * resizes while in "manual" camera mode, clamping only to keep India within bounds.
 */
export function preserveManualCameraOnResize({
  prevTransform,
  prevProjection,
  nextProjection,
  nextIndiaBounds,
  prevWidth,
  prevHeight,
  nextWidth,
  nextHeight,
}: PreserveManualResizeParams): MapTransform {
  const safePrev = isFiniteTransform(prevTransform) ? prevTransform : IDENTITY_TRANSFORM
  if (
    !Number.isFinite(prevWidth) ||
    prevWidth <= 0 ||
    !Number.isFinite(prevHeight) ||
    prevHeight <= 0 ||
    !Number.isFinite(nextWidth) ||
    nextWidth <= 0 ||
    !Number.isFinite(nextHeight) ||
    nextHeight <= 0
  ) {
    return safePrev
  }

  const oldWorldX = (prevWidth / 2 - safePrev.x) / safePrev.k
  const oldWorldY = (prevHeight / 2 - safePrev.y) / safePrev.k
  const inv = prevProjection.invert?.([oldWorldX, oldWorldY]) ?? null
  const centerLonLat: [number, number] =
    inv && Number.isFinite(inv[0]) && Number.isFinite(inv[1]) ? [inv[0], inv[1]] : [79, 21]

  const prevScale = prevProjection.scale()
  const nextScale = nextProjection.scale()
  const scaleRatio =
    Number.isFinite(prevScale) && prevScale > 0 && Number.isFinite(nextScale) && nextScale > 0
      ? prevScale / nextScale
      : 1

  const nextK = clampZoom(safePrev.k * scaleRatio)
  const projectedNext = nextProjection(centerLonLat)
  if (
    !projectedNext ||
    !Number.isFinite(projectedNext[0]) ||
    !Number.isFinite(projectedNext[1])
  ) {
    return clampTransform(
      { k: nextK, x: safePrev.x, y: safePrev.y },
      nextIndiaBounds,
      nextWidth,
      nextHeight
    )
  }

  const nextX = nextWidth / 2 - nextK * projectedNext[0]
  const nextY = nextHeight / 2 - nextK * projectedNext[1]
  return clampTransform(
    { k: nextK, x: nextX, y: nextY },
    nextIndiaBounds,
    nextWidth,
    nextHeight
  )
}

/**
 * Sticky map column activates only on desktop widths (>= 1024px) with enough
 * viewport height (>= 700px) so short laptop windows still scroll the whole map cleanly.
 */
export function shouldMapColumnBeSticky(
  viewportWidth: number,
  viewportHeight: number
): boolean {
  return (
    Number.isFinite(viewportWidth) &&
    Number.isFinite(viewportHeight) &&
    viewportWidth >= 1024 &&
    viewportHeight >= 700
  )
}
