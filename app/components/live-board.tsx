"use client"

import { useEffect, useRef, useState } from "react"
import NumberFlow from "@number-flow/react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { ArrowUpRight, Check, Minus } from "lucide-react"
import type { BorrowerRow, BorrowerStatus, Fill, State } from "@/lib/chain"
import { BASE_SEPOLIA, LASNA } from "@/lib/deployments"
import { fmt, short } from "@/lib/format"

const POLL_MS = 2000
const KEEP_FILLS = 8

/** Totals switch to compact form (1.28B) from 10 million up, so a big market never overflows its card. */
const totalsFormat = (
  v: number
): { notation: "compact" | "standard"; maximumFractionDigits: number } =>
  v >= 10_000_000
    ? { notation: "compact", maximumFractionDigits: 2 }
    : { notation: "standard", maximumFractionDigits: 0 }

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const STATUS: Record<
  BorrowerStatus,
  { label: string; chip: string; dot: string; bar: string }
> = {
  healthy: {
    label: "Healthy",
    chip: "bg-success-soft text-success",
    dot: "bg-success",
    bar: "bg-success",
  },
  watch: {
    label: "Near the line",
    chip: "bg-warning-soft text-warning",
    dot: "bg-warning",
    bar: "bg-warning",
  },
  liquidatable: {
    label: "Underwater",
    chip: "bg-danger-soft text-destructive",
    dot: "bg-destructive",
    bar: "bg-destructive",
  },
  liquidated: {
    label: "Liquidated",
    chip: "bg-brand-soft text-brand",
    dot: "bg-brand",
    bar: "bg-brand",
  },
  closed: {
    label: "No debt",
    chip: "bg-secondary text-muted-foreground",
    dot: "bg-muted-foreground/50",
    bar: "bg-muted-foreground/30",
  },
}

function StatusChip({ status }: { status: BorrowerStatus }) {
  const s = STATUS[status]
  return (
    <motion.span
      key={status}
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ${s.chip}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </motion.span>
  )
}

/** Health bar: the tick marks 1.0, the liquidation line. Range 0.8 to 1.8. */
function HealthBar({
  health,
  status,
}: {
  health: number | null
  status: BorrowerStatus
}) {
  const pct =
    health === null ? 0 : Math.min(1, Math.max(0, (health - 0.8) / 1.0)) * 100
  return (
    <div className="flex items-center gap-3">
      <div
        className="relative hidden h-1.5 w-24 overflow-hidden rounded-full bg-secondary sm:block"
        aria-hidden
      >
        <motion.div
          className={`h-full origin-left rounded-full ${STATUS[status].bar}`}
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ type: "spring", duration: 0.45, bounce: 0 }}
        />
        <span className="absolute inset-y-0 left-[20%] w-px bg-foreground/40" />
      </div>
      <span className="w-12 text-right text-sm whitespace-nowrap tabular-nums">
        {health === null ? (
          <span className="text-muted-foreground">n/a</span>
        ) : health > 99 ? (
          // A dust-sized debt gives an enormous ratio that means nothing to the reader; cap what is shown.
          <span
            title={health.toLocaleString("en-US", { maximumFractionDigits: 2 })}
          >
            99+
          </span>
        ) : (
          <NumberFlow
            value={health}
            format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
          />
        )}
      </span>
    </div>
  )
}

function Metric({
  label,
  children,
  hint,
}: {
  label: string
  children: React.ReactNode
  hint?: string
}) {
  return (
    <div className="panel flex flex-col gap-1 p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">
        {children}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function LiveBoard({
  bonus,
  loopCount,
}: {
  bonus: number
  loopCount: number
}) {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fills, setFills] = useState<Fill[]>([])
  const [flipped, setFlipped] = useState<Record<string, number>>({})
  const prev = useRef<Map<string, BorrowerStatus>>(new Map())

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" })
        if (!res.ok) throw new Error(`state ${res.status}`)
        const s: State = await res.json()
        if (!alive) return
        // A row that was open a moment ago and is now liquidated is the demo moment: mark it so the row can flash.
        const newlyFlipped: Record<string, number> = {}
        for (const b of s.borrowers) {
          const was = prev.current.get(b.address)
          if (was && was !== "liquidated" && b.status === "liquidated")
            newlyFlipped[b.address] = Date.now()
          prev.current.set(b.address, b.status)
        }
        if (Object.keys(newlyFlipped).length)
          setFlipped((f) => ({ ...f, ...newlyFlipped }))
        setFills((old) => {
          const seen = new Set(old.map((f) => f.txHash + f.borrower))
          const fresh = s.fills.filter((f) => !seen.has(f.txHash + f.borrower))
          return fresh.length
            ? [...fresh.reverse(), ...old].slice(0, KEEP_FILLS)
            : old
        })
        setState(s)
        setError(null)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "read failed")
      } finally {
        if (alive) timer = setTimeout(tick, POLL_MS)
      }
    }
    tick()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex flex-col gap-6">
        <section
          aria-label="Market totals"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          {state ? (
            <>
              <Metric label="Supplied" hint="bLOAN">
                <NumberFlow
                  value={state.totalSupply}
                  format={totalsFormat(state.totalSupply)}
                />
              </Metric>
              <Metric
                label="Borrowed"
                hint={`${fmt(state.utilization, 1)}% utilization`}
              >
                <NumberFlow
                  value={state.totalBorrow}
                  format={totalsFormat(state.totalBorrow)}
                />
              </Metric>
              <Metric label="Oracle price" hint="bLOAN per bCOLL">
                <NumberFlow
                  value={state.price}
                  format={{
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }}
                />
              </Metric>
              <Metric
                label="Bonus supplied to beneficiary"
                hint={`across ${plural(loopCount, "recorded loop", "recorded loops")}, bLOAN`}
              >
                <NumberFlow
                  value={bonus}
                  format={{
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }}
                />
              </Metric>
            </>
          ) : (
            [0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="panel h-[104px] animate-pulse bg-secondary/60 motion-reduce:animate-none"
              />
            ))
          )}
        </section>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section
            aria-labelledby="borrowers-h"
            className="panel overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="borrowers-h" className="text-sm font-semibold">
                  Borrowers
                </h2>
                <p className="text-xs text-muted-foreground">
                  Health is collateral value times LLTV over debt. Below 1.00 a
                  loan can be liquidated.
                </p>
              </div>
              <p
                className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
                aria-live="off"
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${error ? "bg-destructive" : "bg-success"}`}
                />
                {error
                  ? "Retrying…"
                  : state
                    ? `Block ${state.block.toLocaleString("en-US")}`
                    : "Connecting…"}
              </p>
            </div>
            {error && !state && (
              <p role="alert" className="px-4 py-6 text-sm text-destructive">
                Could not read Base Sepolia ({error}). Retrying every 2 seconds…
              </p>
            )}
            <div
              className="overflow-x-auto"
              role="region"
              aria-labelledby="borrowers-h"
              tabIndex={0}
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Borrower</th>
                    <th className="hidden px-2 py-2 text-right font-medium md:table-cell">
                      Collateral
                    </th>
                    <th className="hidden px-2 py-2 text-right font-medium md:table-cell">
                      Debt
                    </th>
                    <th className="px-2 py-2 font-medium">Health</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="hidden px-4 py-2 text-right font-medium md:table-cell">
                      Covered
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state && state.borrowers.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-sm text-muted-foreground"
                      >
                        No borrowers in this market yet. Positions appear here
                        as soon as someone borrows.
                      </td>
                    </tr>
                  )}
                  {state
                    ? state.borrowers.map((b) => (
                        <Row
                          key={b.address}
                          b={b}
                          flippedAt={flipped[b.address]}
                        />
                      ))
                    : Array.from({ length: 8 }, (_, i) => (
                        <tr key={i} className="border-b last:border-0">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="h-5 animate-pulse rounded bg-secondary/70 motion-reduce:animate-none" />
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
          </section>

          <aside className="flex flex-col gap-6">
            <section aria-labelledby="coverage-h" className="panel p-4">
              <h2 id="coverage-h" className="text-sm font-semibold">
                Coverage
              </h2>
              <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">
                {state && state.borrowers.length === 0
                  ? "–"
                  : (state?.coveredCount ?? "–")}
                <span className="text-base font-normal text-muted-foreground">
                  {state && state.borrowers.length === 0
                    ? " no borrowers yet"
                    : ` of ${state?.borrowers.length ?? "–"} borrowers`}
                </span>
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                One reactive contract on Lasna mirrors these positions and
                watches the oracle. One liquidator on Base Sepolia does the
                work. No server, no key.
              </p>
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <a
                  className="-my-1 inline-flex items-center gap-0.5 py-1 text-brand underline-offset-4 hover:underline"
                  href={`${LASNA.explorer}/address/${LASNA.backstopReactive}`}
                >
                  Reactive contract{" "}
                  <ArrowUpRight className="size-3" aria-hidden />
                </a>
                <a
                  className="-my-1 inline-flex items-center gap-0.5 py-1 text-brand underline-offset-4 hover:underline"
                  href={`${BASE_SEPOLIA.explorer}/address/${BASE_SEPOLIA.backstop}`}
                >
                  Liquidator <ArrowUpRight className="size-3" aria-hidden />
                </a>
              </p>
            </section>

            <section aria-labelledby="fills-h" className="panel p-4">
              <h2 id="fills-h" className="text-sm font-semibold">
                Live fills
              </h2>
              <ul className="mt-3 flex flex-col gap-2" aria-live="polite">
                <AnimatePresence initial={false}>
                  {fills.map((f) => (
                    <motion.li
                      key={f.txHash + f.borrower}
                      layout
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
                      className="rounded-lg bg-brand-soft px-3 py-2 text-xs"
                    >
                      <p className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          Liquidated {short(f.borrower)}
                        </span>
                        <a
                          className="inline-flex items-center gap-0.5 text-brand underline-offset-4 hover:underline"
                          href={`${BASE_SEPOLIA.explorer}/tx/${f.txHash}`}
                        >
                          {short(f.txHash)}{" "}
                          <ArrowUpRight className="size-3" aria-hidden />
                        </a>
                      </p>
                      <p className="mt-0.5 text-muted-foreground tabular-nums">
                        Repaid {fmt(f.repaid)} · {fmt(f.bonus)} bonus to
                        beneficiary
                      </p>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
              {fills.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No liquidation in the last 40 seconds. When the price moves,
                  fills appear here within a couple of seconds.
                </p>
              )}
            </section>
          </aside>
        </div>
      </div>
    </MotionConfig>
  )
}

function Row({ b, flippedAt }: { b: BorrowerRow; flippedAt?: number }) {
  return (
    <motion.tr
      key={flippedAt ?? "static"}
      initial={flippedAt ? { backgroundColor: "oklch(0.93 0.05 258)" } : false}
      animate={{ backgroundColor: "oklch(1 0 0 / 0)" }}
      transition={{ duration: 0.9, ease: [0.23, 1, 0.32, 1] }}
      className="border-b last:border-0"
    >
      <td className="px-4 py-2.5 whitespace-nowrap">
        <span className="text-muted-foreground tabular-nums">
          #{String(b.index).padStart(2, "0")}
        </span>{" "}
        <a
          className="-my-1 inline-block py-1 font-mono text-xs underline-offset-4 hover:underline"
          href={`${BASE_SEPOLIA.explorer}/address/${b.address}`}
        >
          {short(b.address)}
        </a>
      </td>
      <td className="hidden px-2 py-2.5 text-right tabular-nums md:table-cell">
        <NumberFlow
          value={b.collateral}
          format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
        />
      </td>
      <td className="hidden px-2 py-2.5 text-right tabular-nums md:table-cell">
        <NumberFlow
          value={b.debt}
          format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
        />
      </td>
      <td className="px-2 py-2.5">
        <HealthBar health={b.health} status={b.status} />
      </td>
      <td className="px-2 py-2.5">
        <StatusChip status={b.status} />
      </td>
      <td className="hidden px-4 py-2.5 text-right whitespace-nowrap md:table-cell">
        {b.covered ? (
          <span className="inline-flex items-center gap-1 text-xs text-success">
            <Check className="size-3.5" aria-hidden />
            <span>Mirrored</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Minus className="size-3.5" aria-hidden />
            <span>Not mirrored</span>
          </span>
        )}
      </td>
    </motion.tr>
  )
}
