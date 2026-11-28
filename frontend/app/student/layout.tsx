"use client"

import { useState, useEffect } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { motion, MotionConfig } from "motion/react"
import {
  Compass,
  LayoutDashboard,
  UserCheck,
  Target,
  LogOut,
  Menu,
  X,
  Search,
  CheckCircle2,
} from "lucide-react"
import { useAuthGuard } from "@/lib/auth"
import { ReadinessProvider } from "@/components/readiness-provider"
import { CommandPalette } from "@/components/ui-kit"

const navItems = [
  { name: "Career Navigator", href: "/student", icon: LayoutDashboard },
  { name: "Skill Profile", href: "/student/describe-myself", icon: UserCheck },
  { name: "Skill Analysis", href: "/student/skill-analysis", icon: Target },
]

export default function StudentLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const { authorized, logout } = useAuthGuard("student")
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [paletteToast, setPaletteToast] = useState<string | null>(null)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Global Ctrl+K / Cmd+K shortcut for Student Command Palette
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((prev) => !prev)
      }
    }
    window.addEventListener("keydown", handleGlobalKeyDown)
    return () => window.removeEventListener("keydown", handleGlobalKeyDown)
  }, [])

  // Auto-dismiss palette confirmation toast
  useEffect(() => {
    if (!paletteToast) return
    const timer = setTimeout(() => setPaletteToast(null), 4500)
    return () => clearTimeout(timer)
  }, [paletteToast])

  // Mobile sheet scroll lock & Escape
  useEffect(() => {
    if (!mobileMenuOpen) return

    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [mobileMenuOpen])

  if (!authorized) {
    return (
      <div
        data-mood="student"
        className="flex min-h-screen items-center justify-center bg-background text-muted-foreground text-sm"
      >
        Authenticating...
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-mood="student"
        className="min-h-dvh flex flex-col bg-background text-foreground"
      >
        {/* Mobile labelled sheet (< 768px) portaled into document.body */}
        {mobileMenuOpen &&
          mounted &&
          createPortal(
            <div
              data-mood="student"
              className="fixed inset-0 z-[70] md:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Student Navigation Menu"
            >
              <div
                className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs"
                onClick={() => setMobileMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="fixed inset-x-0 top-0 z-[80] max-h-[85dvh] overflow-y-auto bg-background border-b border-border shadow-raised p-4 space-y-4 rounded-b-2xl">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Compass className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <span className="font-serif text-base font-bold text-foreground block leading-tight">
                        SkillPath Student
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        Hello, explorer · Synthetic data
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="Close navigation menu"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <nav className="grid grid-cols-1 gap-1.5" aria-label="Mobile Student Navigation">
                  {navItems.map((item) => {
                    const Icon = item.icon
                    const isActive =
                      item.href === "/student"
                        ? pathname === "/student"
                        : pathname === item.href || pathname.startsWith(`${item.href}/`)

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`min-h-[44px] flex items-center gap-2.5 px-4 py-2.5 rounded-full text-sm transition-colors ${
                          isActive
                            ? "bg-positive-subtle text-positive-foreground font-semibold border border-primary/25"
                            : "text-foreground hover:bg-muted/70 font-medium"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.name}</span>
                      </Link>
                    )
                  })}
                </nav>

                <div className="pt-3 border-t border-border flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-foreground">Student</span>
                    <span className="text-border">|</span>
                    <Link
                      href="/policy"
                      onClick={() => setMobileMenuOpen(false)}
                      className="min-h-[44px] inline-flex items-center text-muted-foreground hover:text-primary font-medium"
                    >
                      Policymaker view
                    </Link>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false)
                      logout()
                    }}
                    className="min-h-[44px] inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground font-medium px-2"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Log out</span>
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}

        {/* Scoped Student Command Palette (Ctrl K) */}
        <CommandPalette
          isOpen={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          mode="student"
          onStudentAction={(msg) => setPaletteToast(msg)}
        />

        {/* Light-paper editorial Masthead Shell (matches policy paper-white; rounded pill shapes differentiate student) */}
        <header className="sticky top-0 z-30 bg-background/95 backdrop-blur-xs border-b border-border">
          {/* Row 1: Round Brand Mark, Static Greeting, Ctrl K Search, Audience Switch, Log out */}
          <div className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            {/* Round Brand Mark & Static Greeting */}
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/"
                className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full pr-1 shrink-0"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-resting">
                  <Compass className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <span className="font-serif text-lg font-bold tracking-tight text-foreground">
                  SkillPath
                </span>
              </Link>
              <span className="hidden sm:inline-block text-xs text-muted-foreground border-l border-border pl-3 truncate">
                Hello, explorer &middot; Synthetic data
              </span>
            </div>

            {/* Global Search / Ctrl K trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="min-h-[44px] flex-1 max-w-xs hidden sm:inline-flex items-center justify-between gap-2 rounded-full border border-border bg-card px-4 py-2 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shadow-resting"
              aria-label="Open student quick search"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Jump to role, skill, course...</span>
              </span>
              <kbd className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                Ctrl K
              </kbd>
            </button>

            {/* Right controls */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="sm:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Search roles, skills, or courses"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>

              <Link
                href="/policy"
                className="hidden md:inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-medium text-muted-foreground hover:text-primary hover:bg-card/70 transition-colors"
              >
                Policymaker view
              </Link>

              <button
                type="button"
                onClick={logout}
                className="hidden md:inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:border-primary/30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Log out</span>
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden min-h-[44px] inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                <span>Menu</span>
              </button>
            </div>
          </div>

          {/* Row 2: Pill Navigation Tabs with Sliding Pill Indicator (>= 768px) */}
          <div className="hidden md:block border-t border-border/60 bg-background">
            <nav
              className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-2 flex items-center gap-2"
              aria-label="Student Navigation"
            >
              {navItems.map((item) => {
                const Icon = item.icon
                const isActive =
                  item.href === "/student"
                    ? pathname === "/student"
                    : pathname === item.href || pathname.startsWith(`${item.href}/`)

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`relative min-h-[40px] inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isActive
                        ? "font-semibold text-positive-foreground"
                        : "font-medium text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="student-nav-pill"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-positive-subtle border border-primary/25 shadow-resting"
                        aria-hidden="true"
                      />
                    )}
                    <Icon className="h-3.5 w-3.5 relative z-10 shrink-0" aria-hidden="true" />
                    <span className="relative z-10">{item.name}</span>
                  </Link>
                )
              })}
            </nav>
          </div>
        </header>

        {/* Optional Command Palette Action Confirmation */}
        {paletteToast && (
          <div className="max-w-[1140px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3">
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-primary/30 bg-positive-subtle px-4 py-2 text-xs text-positive-foreground flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                <span>{paletteToast}</span>
              </span>
              <button
                type="button"
                onClick={() => setPaletteToast(null)}
                className="text-xs underline underline-offset-2 shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Main Content */}
        <ReadinessProvider>
          <main className="flex-1 w-full max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
            {children}
          </main>
        </ReadinessProvider>
      </div>
    </MotionConfig>
  )
}
