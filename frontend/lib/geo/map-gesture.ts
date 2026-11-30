import type { MapTransform } from "./india-map-logic"

export const MAP_GESTURE_DRAG_THRESHOLD_PX = 4

export type PointerGestureResult = "tap" | "drag" | "ignored"

export interface SvgViewportMetrics {
  left: number
  top: number
  width: number
  height: number
  viewBoxWidth: number
  viewBoxHeight: number
}

export interface UserPoint {
  x: number
  y: number
  scale: number
}

/**
 * Converts client coordinates into SVG viewBox user units accounting for
 * preserveAspectRatio="xMidYMid meet" letterboxing/scaling.
 */
export function clientToUser(
  clientX: number,
  clientY: number,
  metrics: SvgViewportMetrics
): UserPoint {
  const { left, top, width, height, viewBoxWidth, viewBoxHeight } = metrics
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    viewBoxWidth <= 0 ||
    viewBoxHeight <= 0
  ) {
    return {
      x: viewBoxWidth / 2,
      y: viewBoxHeight / 2,
      scale: 1,
    }
  }

  const scale = Math.min(width / viewBoxWidth, height / viewBoxHeight)
  const renderedW = viewBoxWidth * scale
  const renderedH = viewBoxHeight * scale
  const offsetX = left + (width - renderedW) / 2
  const offsetY = top + (height - renderedH) / 2

  return {
    x: (clientX - offsetX) / scale,
    y: (clientY - offsetY) / scale,
    scale,
  }
}

/**
 * Converts a client-space delta vector `(dx, dy)` into SVG viewBox user-unit delta
 * using the SVG's real scale factor.
 */
export function clientDeltaToUser(
  dxClient: number,
  dyClient: number,
  metrics: SvgViewportMetrics
): { dx: number; dy: number } {
  const { width, height, viewBoxWidth, viewBoxHeight } = metrics
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    viewBoxWidth <= 0 ||
    viewBoxHeight <= 0
  ) {
    return { dx: dxClient, dy: dyClient }
  }
  const scale = Math.min(width / viewBoxWidth, height / viewBoxHeight)
  if (!Number.isFinite(scale) || scale <= 0) {
    return { dx: dxClient, dy: dyClient }
  }
  return {
    dx: dxClient / scale,
    dy: dyClient / scale,
  }
}

export interface HitTestDotCandidate {
  districtId: number
  cx: number
  cy: number
  radius: number
  postings: number
}

/**
 * Pure mathematical hit test in SVG viewBox user units against the rendered camera `{ k, x, y }`.
 * Hit radius per dot is `max(12, radius + 4)` in screen/SVG-viewport units (equivalently divided
 * by `k` in world coordinates).
 * When multiple dots contain the point, picks the one drawn on top (smaller postings),
 * breaking equal-postings ties by nearest center distance.
 */
export function hitTestDot<T extends HitTestDotCandidate>(
  pointInUserUnits: { x: number; y: number },
  dots: readonly T[],
  camera: MapTransform
): T | null {
  if (
    !Number.isFinite(pointInUserUnits.x) ||
    !Number.isFinite(pointInUserUnits.y) ||
    !Number.isFinite(camera.k) ||
    camera.k <= 0 ||
    !Number.isFinite(camera.x) ||
    !Number.isFinite(camera.y)
  ) {
    return null
  }

  let best: T | null = null
  let bestDist = Infinity

  for (const d of dots) {
    if (!Number.isFinite(d.cx) || !Number.isFinite(d.cy)) continue
    const screenX = camera.k * d.cx + camera.x
    const screenY = camera.k * d.cy + camera.y
    const hitRadius = Math.max(12, d.radius + 4)
    const dist = Math.hypot(
      pointInUserUnits.x - screenX,
      pointInUserUnits.y - screenY
    )
    if (dist > hitRadius) continue

    if (!best) {
      best = d
      bestDist = dist
      continue
    }

    // Dots are drawn descending by postings, so smaller postings sit visually on top
    if (d.postings < best.postings) {
      best = d
      bestDist = dist
    } else if (d.postings === best.postings && dist < bestDist) {
      best = d
      bestDist = dist
    }
  }

  return best
}

// ============================================================================
// Pure Map Container Pointer Gesture State Machine
// ============================================================================

export interface MapPointerState {
  phase: "idle" | "pending" | "dragging" | "cancelled"
  pointerId: number | null
  pointerType: string
  startClientX: number
  startClientY: number
  startTimeMs: number
  startCamera: MapTransform
  downDotId: number | null
  downStateName: string | null
  captured: boolean
}

export type MapPointerEffect =
  | { type: "capture-pointer"; pointerId: number }
  | { type: "release-capture"; pointerId: number }
  | { type: "pan"; deltaClientX: number; deltaClientY: number; startCamera: MapTransform }
  | { type: "open-dot"; districtId: number }
  | { type: "toggle-state"; stateName: string }

export type MapPointerAction =
  | {
      type: "down"
      pointerId: number
      pointerType: string
      button: number
      clientX: number
      clientY: number
      timeMs: number
      camera: MapTransform
      downDotId: number | null
      downStateName: string | null
    }
  | {
      type: "move"
      pointerId: number
      clientX: number
      clientY: number
    }
  | {
      type: "up"
      pointerId: number
      clientX: number
      clientY: number
      metrics: SvgViewportMetrics
      dots: readonly HitTestDotCandidate[]
      camera: MapTransform
      upStateName: string | null
    }
  | {
      type: "cancel"
      pointerId?: number
    }

export const INITIAL_MAP_POINTER_STATE: Readonly<MapPointerState> = {
  phase: "idle",
  pointerId: null,
  pointerType: "mouse",
  startClientX: 0,
  startClientY: 0,
  startTimeMs: 0,
  startCamera: { k: 1, x: 0, y: 0 },
  downDotId: null,
  downStateName: null,
  captured: false,
}

/**
 * Pure pointer gesture reducer for the map container:
 * - Never captures on pointerdown.
 * - Movement <= 4 CSS px keeps candidate state without camera/dot changes.
 * - Touch at k <= 1 does not start a pan when moved > 4 px (lets browser scroll pan-y).
 * - Movement > 4 CSS px at k > 1 promotes to drag and requests pointer capture.
 * - Second simultaneous pointer or pointercancel cancels cleanly with no tap.
 * - Tap release <= 4 CSS px resolves math hitTestDot first (dot open), else same-state toggle.
 */
export function reduceMapPointer(
  state: MapPointerState,
  action: MapPointerAction
): { state: MapPointerState; effects: MapPointerEffect[] } {
  switch (action.type) {
    case "down": {
      if (action.pointerType === "mouse" && action.button !== 0) {
        return { state, effects: [] }
      }

      // Second simultaneous pointer cancels active gesture safely
      if (
        (state.phase === "pending" || state.phase === "dragging") &&
        state.pointerId !== null &&
        action.pointerId !== state.pointerId
      ) {
        const effects: MapPointerEffect[] = []
        if (state.captured && state.pointerId !== null) {
          effects.push({ type: "release-capture", pointerId: state.pointerId })
        }
        return {
          state: { ...INITIAL_MAP_POINTER_STATE, phase: "cancelled" },
          effects,
        }
      }

      return {
        state: {
          phase: "pending",
          pointerId: action.pointerId,
          pointerType: action.pointerType,
          startClientX: action.clientX,
          startClientY: action.clientY,
          startTimeMs: action.timeMs,
          startCamera: { ...action.camera },
          downDotId: action.downDotId,
          downStateName: action.downStateName,
          captured: false,
        },
        effects: [],
      }
    }

    case "move": {
      if (
        (state.phase !== "pending" && state.phase !== "dragging") ||
        state.pointerId !== action.pointerId
      ) {
        return { state, effects: [] }
      }

      const dxClient = action.clientX - state.startClientX
      const dyClient = action.clientY - state.startClientY
      const dist = Math.hypot(dxClient, dyClient)

      if (state.phase === "pending") {
        if (dist <= MAP_GESTURE_DRAG_THRESHOLD_PX) {
          return { state, effects: [] }
        }

        // At k <= 1 on touch, let the browser handle vertical page scrolling (no pan/capture)
        if (state.pointerType === "touch" && state.startCamera.k <= 1) {
          return {
            state: { ...INITIAL_MAP_POINTER_STATE, phase: "cancelled" },
            effects: [],
          }
        }

        if (state.startCamera.k > 1) {
          return {
            state: { ...state, phase: "dragging", captured: true },
            effects: [
              { type: "capture-pointer", pointerId: action.pointerId },
              {
                type: "pan",
                deltaClientX: dxClient,
                deltaClientY: dyClient,
                startCamera: state.startCamera,
              },
            ],
          }
        }

        // Mouse moved > 4 px at k = 1: mark dragging so pointerup never counts as a tap
        return {
          state: { ...state, phase: "dragging", captured: false },
          effects: [],
        }
      }

      // Already dragging
      if (state.startCamera.k > 1) {
        return {
          state,
          effects: [
            {
              type: "pan",
              deltaClientX: dxClient,
              deltaClientY: dyClient,
              startCamera: state.startCamera,
            },
          ],
        }
      }
      return { state, effects: [] }
    }

    case "up": {
      if (state.phase === "cancelled") {
        return { state: INITIAL_MAP_POINTER_STATE, effects: [] }
      }
      if (state.pointerId !== action.pointerId) {
        return { state, effects: [] }
      }

      const effects: MapPointerEffect[] = []
      if (state.captured) {
        effects.push({ type: "release-capture", pointerId: action.pointerId })
      }

      if (state.phase !== "pending") {
        return { state: INITIAL_MAP_POINTER_STATE, effects }
      }

      const dist = Math.hypot(
        action.clientX - state.startClientX,
        action.clientY - state.startClientY
      )
      if (dist > MAP_GESTURE_DRAG_THRESHOLD_PX) {
        return { state: INITIAL_MAP_POINTER_STATE, effects }
      }

      // Classify as TAP: resolve dot hit purely by math first
      const userPt = clientToUser(action.clientX, action.clientY, action.metrics)
      const hitDot = hitTestDot(userPt, action.dots, action.camera)
      if (hitDot) {
        effects.push({ type: "open-dot", districtId: hitDot.districtId })
        return { state: INITIAL_MAP_POINTER_STATE, effects }
      }

      if (
        state.downStateName &&
        action.upStateName &&
        state.downStateName === action.upStateName
      ) {
        effects.push({ type: "toggle-state", stateName: action.upStateName })
      }

      return { state: INITIAL_MAP_POINTER_STATE, effects }
    }

    case "cancel": {
      if (
        action.pointerId !== undefined &&
        state.pointerId !== null &&
        action.pointerId !== state.pointerId
      ) {
        return { state, effects: [] }
      }
      const effects: MapPointerEffect[] = []
      if (state.captured && state.pointerId !== null) {
        effects.push({ type: "release-capture", pointerId: state.pointerId })
      }
      return { state: INITIAL_MAP_POINTER_STATE, effects }
    }
  }
}

// ============================================================================
// Compatibility helpers retained for existing unit tests
// ============================================================================

export interface PointerDownSample {
  pointerId: number
  x: number
  y: number
  timeMs: number
  pointerType?: string
  button?: number
  isPrimary?: boolean
}

export interface PointerMoveSample {
  pointerId: number
  x: number
  y: number
  timeMs: number
}

export interface ActiveGestureSession {
  pointerId: number
  startX: number
  startY: number
  startTimeMs: number
  startTransformX: number
  startTransformY: number
  activePointerIds: Set<number>
  multiTouch: boolean
  dragStarted: boolean
}

export function beginGestureSession(
  existing: ActiveGestureSession | null,
  sample: PointerDownSample,
  startTransformX: number,
  startTransformY: number
): ActiveGestureSession | null {
  if (sample.pointerType === "mouse" && sample.button !== undefined && sample.button !== 0) {
    return existing
  }
  if (existing) {
    const nextIds = new Set(existing.activePointerIds)
    nextIds.add(sample.pointerId)
    return {
      ...existing,
      activePointerIds: nextIds,
      multiTouch: nextIds.size > 1 || existing.multiTouch,
    }
  }
  return {
    pointerId: sample.pointerId,
    startX: sample.x,
    startY: sample.y,
    startTimeMs: sample.timeMs,
    startTransformX,
    startTransformY,
    activePointerIds: new Set([sample.pointerId]),
    multiTouch: false,
    dragStarted: false,
  }
}

export function advanceGestureSession(
  session: ActiveGestureSession | null,
  sample: PointerMoveSample,
  thresholdPx: number = MAP_GESTURE_DRAG_THRESHOLD_PX
): {
  session: ActiveGestureSession | null
  shouldCaptureNow: boolean
  isDragging: boolean
} {
  if (!session || session.multiTouch || session.pointerId !== sample.pointerId) {
    return { session, shouldCaptureNow: false, isDragging: false }
  }
  if (session.dragStarted) {
    return { session, shouldCaptureNow: false, isDragging: true }
  }
  const dist = Math.hypot(sample.x - session.startX, sample.y - session.startY)
  if (dist > thresholdPx) {
    return {
      session: { ...session, dragStarted: true },
      shouldCaptureNow: true,
      isDragging: true,
    }
  }
  return { session, shouldCaptureNow: false, isDragging: false }
}

export function finishGestureSession(
  session: ActiveGestureSession | null,
  sample: PointerMoveSample,
  thresholdPx: number = MAP_GESTURE_DRAG_THRESHOLD_PX
): {
  result: PointerGestureResult
  remainingSession: ActiveGestureSession | null
} {
  if (!session) return { result: "ignored", remainingSession: null }
  const nextIds = new Set(session.activePointerIds)
  nextIds.delete(sample.pointerId)
  if (nextIds.size > 0) {
    return {
      result: "ignored",
      remainingSession: {
        ...session,
        activePointerIds: nextIds,
        multiTouch: true,
      },
    }
  }
  if (session.multiTouch || session.pointerId !== sample.pointerId) {
    return { result: "ignored", remainingSession: null }
  }
  const dist = Math.hypot(sample.x - session.startX, sample.y - session.startY)
  return {
    result: session.dragStarted || dist > thresholdPx ? "drag" : "tap",
    remainingSession: null,
  }
}

export function classifyPointerSequence(
  down: PointerDownSample,
  moves: readonly PointerMoveSample[],
  up: PointerMoveSample,
  additionalPointers: readonly PointerDownSample[] = [],
  thresholdPx: number = MAP_GESTURE_DRAG_THRESHOLD_PX
): PointerGestureResult {
  let session = beginGestureSession(null, down, 0, 0)
  for (const extra of additionalPointers) {
    session = beginGestureSession(session, extra, 0, 0)
  }
  for (const m of moves) {
    session = advanceGestureSession(session, m, thresholdPx).session
  }
  return finishGestureSession(session, up, thresholdPx).result
}
