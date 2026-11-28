"use client"

import React, { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { motion, AnimatePresence, useInView } from "motion/react"
import { Check, Info, X } from "lucide-react"
import { useCountUp, usePrefersReducedMotion } from "./motion-hooks"
import { DeltaBadge } from "./delta-badge"
import { LowSampleBadge } from "./data-badge"
import type { SkillDemandItem, SkillTrendItem } from "@/lib/demand-api"
import {
  buildLearningStepReason,
  type LearningPathStop,
} from "@/lib/student"
import { cn } from "@/lib/utils"

/* ==========================================================================
   ReadinessRing: Warm SVG progress ring with serif count-up.
   Animates ONLY stroke-dashoffset and opacity/scale; exposes final value to screen readers.
   ========================================================================== */

export interface ReadinessRingProps {
  /** Readiness percentage from 0 to 100 */
  percentage: number
  /** Accessible label describing the readiness percentage */
  label?: string
  /** Optional subtitle below the ring figure */
  caption?: string
  size?: number
  strokeWidth?: number
  className?: string
}

export function ReadinessRing({
  percentage,
  label = "Role readiness percentage",
  caption,
  size = 152,
  strokeWidth = 11,
  className = "",
}: ReadinessRingProps) {
  const reducedMotion = usePrefersReducedMotion()
  const ref = useRef<HTMLDivElement | null>(null)
  const isInView = useInView(ref, { once: true, margin: "-10px" })

  const clamped = Math.min(100, Math.max(0, percentage))
  const targetRounded = Math.round(clamped)
  const animatedInt = useCountUp(targetRounded, 520, isInView)

  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference - (clamped / 100) * circumference

  return (
    <div
      ref={ref}
      className={cn("relative inline-flex flex-col items-center justify-center shrink-0", className)}
    >
      <span className="sr-only">
        {label}: {clamped.toFixed(1)}%
      </span>

      <div
        className="relative flex items-center justify-center"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
        >
          {/* Background track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--border)"
            strokeWidth={strokeWidth}
          />
          {/* Progress stroke */}
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={
              reducedMotion
                ? { strokeDashoffset: dashOffset }
                : { strokeDashoffset: circumference }
            }
            animate={{ strokeDashoffset: dashOffset }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { duration: 0.55, ease: "easeOut" }
            }
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-foreground tabular-nums leading-none">
            {reducedMotion ? `${targetRounded}%` : `${animatedInt}%`}
          </span>
          {caption && (
            <span className="mt-1 text-[11px] font-medium text-muted-foreground leading-tight">
              {caption}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/* ==========================================================================
   MilestoneToast: Fixed bottom toast (takes zero layout space), auto-dismisses after 4s.
   Uses white surface with deep-blue left rule and icon; static text only under reduced motion.
   ========================================================================== */

const PARTICLE_OFFSETS = [
  { x: -38, y: -22 },
  { x: -24, y: -32 },
  { x: -8, y: -36 },
  { x: 10, y: -34 },
  { x: 26, y: -30 },
  { x: 40, y: -20 },
  { x: -32, y: 18 },
  { x: 32, y: 18 },
  { x: -16, y: 28 },
  { x: 16, y: 28 },
]

export function MilestoneBanner({
  threshold,
  onDismiss,
}: {
  threshold: number | null
  onDismiss: () => void
}) {
  const reducedMotion = usePrefersReducedMotion()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Auto-dismiss after 4 seconds
  useEffect(() => {
    if (threshold === null) return
    const timer = setTimeout(() => {
      onDismiss()
    }, 4000)
    return () => clearTimeout(timer)
  }, [threshold, onDismiss])

  if (!mounted) return null

  return createPortal(
    <div
      data-mood="student"
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[75] flex justify-center px-4"
    >
      <AnimatePresence>
        {threshold !== null && (
          <motion.div
            key={`milestone-${threshold}`}
            role="status"
            aria-live="polite"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 8 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, ease: "easeOut" }}
            className="pointer-events-auto relative overflow-hidden w-full max-w-md rounded-2xl border border-border border-l-4 border-l-primary bg-card px-4 py-3 text-foreground shadow-raised flex items-center justify-between gap-3"
          >
            {/* Brief particle burst on non-reduced motion (10 particles, transform + opacity, 750ms) */}
            {!reducedMotion && (
              <div
                className="pointer-events-none absolute left-8 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              >
                {PARTICLE_OFFSETS.map((pt, idx) => (
                  <motion.span
                    key={idx}
                    initial={{ x: 0, y: 0, scale: 0.4, opacity: 0.95 }}
                    animate={{ x: pt.x, y: pt.y, scale: 1, opacity: 0 }}
                    transition={{ duration: 0.75, ease: "easeOut" }}
                    className="absolute h-2 w-2 rounded-full bg-primary"
                  />
                ))}
              </div>
            )}

            <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium relative z-10">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold shrink-0">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>
                Milestone reached:{" "}
                <strong className="font-semibold text-positive-foreground">
                  {threshold === 100
                    ? "100% readiness across all listed top skills!"
                    : `${threshold}% readiness for this role!`}
                </strong>
              </span>
            </div>

            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss milestone notification"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body
  )
}

/* ==========================================================================
   LearningPathTimeline: Vertical 3-stop journey ("Start with these 3", "Then", "Later").
   Styled in the shared deep-blue accent; draws spine once via scaleY, nodes spring pop when completed.
   ========================================================================== */

export interface LearningPathTimelineProps {
  stops: LearningPathStop[]
  trendLookup: (skill: SkillDemandItem) => SkillTrendItem | undefined
  isLowSampleCheck: (postings?: number) => boolean
  coveredSkillIds?: Set<number>
  onSkillClick?: (skill: SkillDemandItem) => void
}

export function LearningPathTimeline({
  stops,
  trendLookup,
  isLowSampleCheck,
  coveredSkillIds,
  onSkillClick,
}: LearningPathTimelineProps) {
  const reducedMotion = usePrefersReducedMotion()
  const ref = useRef<HTMLDivElement | null>(null)
  const isInView = useInView(ref, { once: true, margin: "-20px" })

  return (
    <div ref={ref} className="relative pl-7 sm:pl-9 space-y-6">
      {/* Vertical journey spine drawing once from top via scaleY */}
      <motion.div
        aria-hidden="true"
        style={{ transformOrigin: "top center" }}
        initial={reducedMotion ? { scaleY: 1 } : { scaleY: 0 }}
        animate={isInView || reducedMotion ? { scaleY: 1 } : { scaleY: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.45, ease: "easeOut" }}
        className="absolute left-3 sm:left-4 top-2 bottom-2 w-0.5 bg-primary/25 rounded-full"
      />

      {stops.map((stop, stopIdx) => {
        const allStopCovered =
          coveredSkillIds !== undefined &&
          stop.items.length > 0 &&
          stop.items.every((item) => coveredSkillIds.has(item.skillId))

        return (
          <div key={stop.id} className="relative space-y-2.5">
            {/* Stop node with spring pop when completed */}
            <motion.div
              aria-hidden="true"
              initial={false}
              animate={
                reducedMotion
                  ? { scale: 1 }
                  : allStopCovered
                  ? { scale: [1, 1.16, 1] }
                  : { scale: 1 }
              }
              transition={{ duration: reducedMotion ? 0 : 0.28, ease: "easeOut" }}
              className={cn(
                "absolute -left-7 sm:-left-9 top-0.5 flex h-6 w-6 sm:h-8 sm:w-8 items-center justify-center rounded-full border-2 text-[11px] font-mono font-bold transition-colors",
                allStopCovered
                  ? "bg-primary border-primary text-primary-foreground shadow-resting"
                  : stopIdx === 0
                  ? "bg-positive-subtle border-primary text-positive-foreground"
                  : "bg-card border-primary/40 text-primary"
              )}
            >
              {allStopCovered ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <span>{stopIdx + 1}</span>
              )}
            </motion.div>

            <div className="pl-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h3 className="font-serif text-base sm:text-lg font-semibold text-foreground">
                  {stop.title}
                </h3>
                <span className="text-xs text-muted-foreground">
                  {stop.subtitle}
                </span>
              </div>

              <div className="mt-2 divide-y divide-border/70 border-y border-border/70">
                {stop.items.map((skill) => {
                  const trend = trendLookup(skill)
                  const lowSample = isLowSampleCheck(trend?.postingsLatest)
                  const reason = buildLearningStepReason(skill, trend, lowSample)

                  const rowContent = (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground break-words">
                            {skill.name}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {skill.category}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
                          {reason}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                        {lowSample && <LowSampleBadge />}
                        {trend && (
                          <DeltaBadge value={trend.change} size="sm" showLabel />
                        )}
                        <span className="font-serif text-sm font-bold tabular-nums text-foreground">
                          {(skill.share * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  )

                  if (onSkillClick) {
                    return (
                      <button
                        key={skill.skillId}
                        type="button"
                        onClick={() => onSkillClick(skill)}
                        className="w-full text-left px-2 -mx-2 rounded-lg hover:bg-positive-subtle/50 transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {rowContent}
                      </button>
                    )
                  }

                  return (
                    <div key={skill.skillId} className="px-1">
                      {rowContent}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/* ==========================================================================
   HonestyNote: Tokenized synthetic-data & local-storage honesty banner.
   ========================================================================== */

export function HonestyNote({ className = "" }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-positive/30 bg-positive-subtle/80 px-4 py-3 text-xs text-positive-foreground flex items-start gap-2.5 shadow-resting",
        className
      )}
    >
      <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="font-medium text-foreground">
          Your ticks are saved in this browser only (demo, no accounts). Clearing browser data erases them.
        </p>
        <p className="text-positive-foreground">All data is synthetic.</p>
      </div>
    </div>
  )
}
