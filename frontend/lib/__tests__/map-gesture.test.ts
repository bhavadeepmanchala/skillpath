import { describe, it, expect } from "vitest"
import {
  advanceGestureSession,
  beginGestureSession,
  classifyPointerSequence,
  clientDeltaToUser,
  clientToUser,
  finishGestureSession,
  hitTestDot,
  INITIAL_MAP_POINTER_STATE,
  reduceMapPointer,
  type SvgViewportMetrics,
} from "../geo/map-gesture"

describe("map-gesture", () => {
  it("classifies small jitter <= 4 px as a tap and never requests pointer capture on pointerdown", () => {
    const session0 = beginGestureSession(
      null,
      { pointerId: 1, x: 100, y: 200, timeMs: 0, pointerType: "mouse", button: 0 },
      0,
      0
    )
    expect(session0).not.toBeNull()

    const moveStep = advanceGestureSession(session0, {
      pointerId: 1,
      x: 103,
      y: 202.5,
      timeMs: 40,
    })
    expect(moveStep.shouldCaptureNow).toBe(false)
    expect(moveStep.isDragging).toBe(false)

    const endStep = finishGestureSession(moveStep.session, {
      pointerId: 1,
      x: 102,
      y: 201,
      timeMs: 90,
    })
    expect(endStep.result).toBe("tap")
    expect(endStep.remainingSession).toBeNull()
  })

  it("treats slow press within 4 px as tap and ignores multi-touch", () => {
    expect(
      classifyPointerSequence(
        { pointerId: 3, x: 240, y: 310, timeMs: 100, pointerType: "mouse", button: 0 },
        [{ pointerId: 3, x: 241, y: 311, timeMs: 900 }],
        { pointerId: 3, x: 241, y: 311, timeMs: 1400 }
      )
    ).toBe("tap")

    expect(
      classifyPointerSequence(
        { pointerId: 10, x: 100, y: 100, timeMs: 0, pointerType: "touch" },
        [{ pointerId: 10, x: 120, y: 120, timeMs: 30 }],
        { pointerId: 10, x: 120, y: 120, timeMs: 60 },
        [{ pointerId: 11, x: 180, y: 180, timeMs: 15, pointerType: "touch" }]
      )
    ).toBe("ignored")
  })

  it("converts clientToUser and clientDeltaToUser across scales 0.5, 1, and 2 with letterboxed viewBox", () => {
    // viewBox 640x680 at scale 0.5 -> rendered size 320x340 inside wider container 400x340 (offsetX = 40)
    const mHalf: SvgViewportMetrics = {
      left: 10,
      top: 20,
      width: 400,
      height: 340,
      viewBoxWidth: 640,
      viewBoxHeight: 680,
    }
    expect(clientDeltaToUser(20, -10, mHalf)).toEqual({ dx: 40, dy: -20 })
    const ptHalf = clientToUser(10 + 40 + 160, 20 + 170, mHalf)
    expect(ptHalf.scale).toBeCloseTo(0.5, 5)
    expect(ptHalf.x).toBeCloseTo(320, 5)
    expect(ptHalf.y).toBeCloseTo(340, 5)

    // scale 1
    const mOne: SvgViewportMetrics = {
      left: 0,
      top: 0,
      width: 640,
      height: 680,
      viewBoxWidth: 640,
      viewBoxHeight: 680,
    }
    expect(clientDeltaToUser(15, 25, mOne)).toEqual({ dx: 15, dy: 25 })
    expect(clientToUser(120, 220, mOne)).toMatchObject({ x: 120, y: 220, scale: 1 })

    // scale 2
    const mTwo: SvgViewportMetrics = {
      left: 50,
      top: 100,
      width: 1280,
      height: 1360,
      viewBoxWidth: 640,
      viewBoxHeight: 680,
    }
    expect(clientDeltaToUser(40, -60, mTwo)).toEqual({ dx: 20, dy: -30 })
    const ptTwo = clientToUser(50 + 640, 100 + 680, mTwo)
    expect(ptTwo.scale).toBeCloseTo(2, 5)
    expect(ptTwo.x).toBeCloseTo(320, 5)
    expect(ptTwo.y).toBeCloseTo(340, 5)
  })

  it("hitTestDot resolves inside/outside, minimum hit radius across zoom k=1 and k=3, top overlapping dot, and nearest tie", () => {
    const dots = [
      { districtId: 1, cx: 200, cy: 200, radius: 14, postings: 2500 },
      { districtId: 2, cx: 208, cy: 200, radius: 6, postings: 400 },
      { districtId: 3, cx: 350, cy: 350, radius: 3, postings: 150 },
      { districtId: 4, cx: 364, cy: 350, radius: 3, postings: 150 },
    ]
    const cam1 = { k: 1, x: 0, y: 0 }
    const cam3 = { k: 3, x: -400, y: -400 }

    // Outside all dots
    expect(hitTestDot({ x: 50, y: 50 }, dots, cam1)).toBeNull()

    // Overlapping large dot (id 1) and smaller top dot (id 2): picks id 2 (drawn on top)
    expect(hitTestDot({ x: 204, y: 200 }, dots, cam1)?.districtId).toBe(2)

    // Min 12 px hit radius on tiny radius=3 dot (id 3 at 350,350): 11 px away hits, 13 px away misses
    expect(hitTestDot({ x: 339, y: 350 }, dots, cam1)?.districtId).toBe(3)
    expect(hitTestDot({ x: 337, y: 350 }, dots, cam1)).toBeNull()

    // Equal-postings tie (id 3 vs id 4): nearest center wins (355 vs 360)
    expect(hitTestDot({ x: 356, y: 350 }, dots, cam1)?.districtId).toBe(3)
    expect(hitTestDot({ x: 359, y: 350 }, dots, cam1)?.districtId).toBe(4)

    // At k=3, world (350,350) maps to viewBox (650,650), and hit radius remains 12 viewBox px (11 px away hits)
    expect(hitTestDot({ x: 639, y: 650 }, dots, cam3)?.districtId).toBe(3)
    expect(hitTestDot({ x: 637, y: 650 }, dots, cam3)).toBeNull()
  })

  it("reduces pointer state across tap on dot, tap on state, drag from dot, pointercancel, second pointer, and touch k=1", () => {
    const metrics: SvgViewportMetrics = {
      left: 0,
      top: 0,
      width: 640,
      height: 680,
      viewBoxWidth: 640,
      viewBoxHeight: 680,
    }
    const dots = [{ districtId: 42, cx: 250, cy: 300, radius: 10, postings: 1200 }]
    const cam1 = { k: 1, x: 0, y: 0 }
    const cam3 = { k: 3, x: -300, y: -300 }

    // 1. Small movement within 4 px on dot -> opens dot ONLY (never toggles state)
    let res = reduceMapPointer(INITIAL_MAP_POINTER_STATE, {
      type: "down",
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 250,
      clientY: 300,
      timeMs: 0,
      camera: cam1,
      downDotId: 42,
      downStateName: "West Bengal",
    })
    expect(res.effects).toEqual([]) // NO pointer capture on down!
    res = reduceMapPointer(res.state, { type: "move", pointerId: 1, clientX: 252, clientY: 302 })
    expect(res.effects).toEqual([])
    res = reduceMapPointer(res.state, {
      type: "up",
      pointerId: 1,
      clientX: 252,
      clientY: 302,
      metrics,
      dots,
      camera: cam1,
      upStateName: "West Bengal",
    })
    expect(res.effects).toEqual([{ type: "open-dot", districtId: 42 }])

    // 2. Tap on empty state toggles ONLY when down & up are on same state
    res = reduceMapPointer(INITIAL_MAP_POINTER_STATE, {
      type: "down",
      pointerId: 2,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 100,
      timeMs: 0,
      camera: cam1,
      downDotId: null,
      downStateName: "Karnataka",
    })
    const diffStateUp = reduceMapPointer(res.state, {
      type: "up",
      pointerId: 2,
      clientX: 101,
      clientY: 100,
      metrics,
      dots,
      camera: cam1,
      upStateName: "Maharashtra",
    })
    expect(diffStateUp.effects).toEqual([])

    const sameStateUp = reduceMapPointer(res.state, {
      type: "up",
      pointerId: 2,
      clientX: 101,
      clientY: 100,
      metrics,
      dots,
      camera: cam1,
      upStateName: "Karnataka",
    })
    expect(sameStateUp.effects).toEqual([
      { type: "toggle-state", stateName: "Karnataka" },
    ])

    // 3. Drag starting on a dot at k > 1 pans and NEVER opens drawer even if pointer returns
    const dotScreenAtK3 = { x: 3 * 250 - 300, y: 3 * 300 - 300 }
    let dragRes = reduceMapPointer(INITIAL_MAP_POINTER_STATE, {
      type: "down",
      pointerId: 3,
      pointerType: "mouse",
      button: 0,
      clientX: dotScreenAtK3.x,
      clientY: dotScreenAtK3.y,
      timeMs: 0,
      camera: cam3,
      downDotId: 42,
      downStateName: "West Bengal",
    })
    dragRes = reduceMapPointer(dragRes.state, {
      type: "move",
      pointerId: 3,
      clientX: dotScreenAtK3.x + 10,
      clientY: dotScreenAtK3.y,
    })
    expect(dragRes.state.phase).toBe("dragging")
    expect(dragRes.effects.some((e) => e.type === "capture-pointer")).toBe(true)
    expect(dragRes.effects.some((e) => e.type === "pan")).toBe(true)

    const dragUp = reduceMapPointer(dragRes.state, {
      type: "up",
      pointerId: 3,
      clientX: dotScreenAtK3.x,
      clientY: dotScreenAtK3.y,
      metrics,
      dots,
      camera: cam3,
      upStateName: "West Bengal",
    })
    expect(dragUp.effects).toEqual([{ type: "release-capture", pointerId: 3 }])

    // 4. pointercancel releases capture and emits no tap
    const cancelRes = reduceMapPointer(dragRes.state, { type: "cancel", pointerId: 3 })
    expect(cancelRes.state.phase).toBe("idle")
    expect(cancelRes.effects).toEqual([{ type: "release-capture", pointerId: 3 }])

    // 5. Second simultaneous pointer cancels gesture with no tap
    let multiRes = reduceMapPointer(INITIAL_MAP_POINTER_STATE, {
      type: "down",
      pointerId: 4,
      pointerType: "touch",
      button: 0,
      clientX: 250,
      clientY: 300,
      timeMs: 0,
      camera: cam1,
      downDotId: 42,
      downStateName: "West Bengal",
    })
    multiRes = reduceMapPointer(multiRes.state, {
      type: "down",
      pointerId: 5,
      pointerType: "touch",
      button: 0,
      clientX: 300,
      clientY: 300,
      timeMs: 10,
      camera: cam1,
      downDotId: null,
      downStateName: null,
    })
    expect(multiRes.state.phase).toBe("cancelled")
    const afterMultiUp = reduceMapPointer(multiRes.state, {
      type: "up",
      pointerId: 4,
      clientX: 250,
      clientY: 300,
      metrics,
      dots,
      camera: cam1,
      upStateName: "West Bengal",
    })
    expect(afterMultiUp.effects).toEqual([])

    // 6. Touch swipe at k = 1 does NOT start pan or capture (lets browser scroll pan-y)
    let touchK1 = reduceMapPointer(INITIAL_MAP_POINTER_STATE, {
      type: "down",
      pointerId: 6,
      pointerType: "touch",
      button: 0,
      clientX: 250,
      clientY: 300,
      timeMs: 0,
      camera: cam1,
      downDotId: 42,
      downStateName: null,
    })
    touchK1 = reduceMapPointer(touchK1.state, {
      type: "move",
      pointerId: 6,
      clientX: 250,
      clientY: 320,
    })
    expect(touchK1.state.phase).toBe("cancelled")
    expect(touchK1.effects).toEqual([])
  })
})
