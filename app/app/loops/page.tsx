import { ArrowUpRight } from "lucide-react"
import { loopsData } from "@/lib/data"
import { BASE_SEPOLIA, LASNA } from "@/lib/deployments"
import { fmt, fmtMs, short } from "@/lib/format"

export const metadata = { title: "Loops · Backstop" }

function Stat({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="panel flex flex-col gap-1 p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">
        {value}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function TxLink({
  href,
  hash,
  label,
}: {
  href: string
  hash: string
  label: string
}) {
  return (
    <a
      href={href}
      className="-my-1 inline-flex items-center gap-1 py-1 text-xs whitespace-nowrap underline-offset-4 hover:underline"
      aria-label={`${label} transaction ${hash}`}
    >
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-brand">{short(hash)}</span>
      <ArrowUpRight className="size-3 text-brand" aria-hidden />
    </a>
  )
}

function Txs({ l }: { l: (typeof loopsData.loops)[number] }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      <TxLink
        href={`${BASE_SEPOLIA.explorer}/tx/${l.priceTx}`}
        hash={l.priceTx}
        label="Price"
      />
      <TxLink
        href={`${LASNA.explorer}/tx/${l.lasnaTx}`}
        hash={l.lasnaTx}
        label="Lasna"
      />
      <TxLink
        href={`${BASE_SEPOLIA.explorer}/tx/${l.liqTx}`}
        hash={l.liqTx}
        label="Fill"
      />
    </span>
  )
}

export default function LoopsPage() {
  const { summary, loops } = loopsData
  const rows = [...loops].reverse()

  // Bars share one log scale so 0.5 s and 10 minutes can sit in one chart.
  const comparison = [
    { name: "Backstop", note: "measured", ms: summary.latency.p50, own: true },
    {
      name: "Keeper polling every 3 blocks",
      note: "modelled",
      ms: summary.poll3.p50,
      own: false,
    },
    {
      name: "Keeper polling every 10 s",
      note: "modelled",
      ms: summary.poll10s.p50,
      own: false,
    },
    {
      name: "Scanner polling every 20 min",
      note: "modelled",
      ms: summary.poll20min.p50,
      own: false,
    },
  ]
  const lo = Math.log10(100)
  const hi = Math.log10(summary.poll20min.p50 * 1.2)
  const width = (ms: number) =>
    `${Math.max(2, ((Math.log10(ms) - lo) / (hi - lo)) * 100)}%`

  return (
    <main
      id="main"
      className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pt-8 sm:px-6"
    >
      <header className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">
          Recorded from chain · {summary.loops}{" "}
          {summary.loops === 1 ? "loop" : "loops"}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">
          Every loop Backstop has run
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Each loop is a price push on Base Sepolia, a reaction on Lasna and a
          liquidation on Base Sepolia. Times are Base Sepolia block timestamps,
          from the price block to the liquidation block.
        </p>
      </header>

      <section
        aria-label="Summary"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <Stat
          label="Median latency"
          value={fmtMs(summary.latency.p50)}
          hint={`slowest ${fmtMs(summary.latency.max)}`}
        />
        <Stat
          label="95th percentile"
          value={fmtMs(summary.latency.p95)}
          hint={`fastest ${fmtMs(summary.latency.min)}`}
        />
        <Stat
          label="Borrowers liquidated"
          value={String(summary.borrowersLiquidated)}
          hint={`in ${summary.loops} ${summary.loops === 1 ? "loop" : "loops"}`}
        />
        <Stat
          label="Bonus supplied to beneficiary"
          value={`${fmt(summary.bonus)}`}
          hint="bLOAN, from Filled events"
        />
      </section>

      <section aria-labelledby="cmp-h" className="panel p-4 sm:p-5">
        <h2 id="cmp-h" className="text-sm font-semibold">
          Median time from price move to liquidation
        </h2>
        <ul className="mt-4 flex flex-col gap-3">
          {comparison.map((c) => (
            <li
              key={c.name}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[280px_minmax(0,1fr)_80px]"
            >
              <span className={c.own ? "font-medium" : "text-muted-foreground"}>
                {c.name}{" "}
                <span className="text-xs text-muted-foreground">
                  · {c.note}
                </span>
              </span>
              <span className="text-right tabular-nums sm:order-3">
                {fmtMs(c.ms)}
              </span>
              <span
                className="col-span-2 h-2 rounded-full bg-secondary sm:order-2 sm:col-span-1"
                aria-hidden
              >
                <span
                  className={`block h-full rounded-full ${c.own ? "bg-brand" : "bg-foreground/25"}`}
                  style={{ width: width(c.ms) }}
                />
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted-foreground">
          Bars use a log scale. Polling rows are a model on the same block
          timestamps with a phase fixed by each price transaction hash, not a
          live keeper. On Base Sepolia (about {Math.round(summary.blockMs)} ms
          blocks) a keeper that polls every 3 blocks is faster than Backstop.
          Backstop’s edge is coverage: it runs with no server, no key and no one
          having to be online.
        </p>
      </section>

      <section aria-labelledby="loops-h" className="panel overflow-hidden">
        <div className="border-b px-4 py-3">
          <h2 id="loops-h" className="text-sm font-semibold">
            Loop log
          </h2>
        </div>
        <ul className="divide-y sm:hidden">
          {rows.map((l) => (
            <li key={l.loop} className="flex flex-col gap-2 px-4 py-3">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium tabular-nums">
                  #{l.loop}{" "}
                  <span className="font-normal text-muted-foreground">
                    −{l.shockPct}% to {fmt(l.shockPrice)}
                  </span>
                </span>
                <span className="text-sm font-semibold tabular-nums">
                  {fmtMs(l.latencyMs)}
                </span>
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {l.filled} {l.filled === 1 ? "borrower" : "borrowers"} ·{" "}
                {fmt(l.bonus)} bLOAN bonus
              </p>
              <Txs l={l} />
            </li>
          ))}
        </ul>
        <div
          className="hidden overflow-x-auto sm:block"
          role="region"
          aria-labelledby="loops-h"
          tabIndex={0}
        >
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Loop</th>
                <th className="px-2 py-2 font-medium">Price shock</th>
                <th className="px-2 py-2 text-right font-medium">Borrowers</th>
                <th className="px-2 py-2 text-right font-medium">Latency</th>
                <th className="px-2 py-2 text-right font-medium">
                  Bonus (bLOAN)
                </th>
                <th className="px-4 py-2 font-medium">Transactions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.loop} className="border-b last:border-0">
                  <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                    #{l.loop}
                  </td>
                  <td className="px-2 py-2.5 tabular-nums">
                    −{l.shockPct}%{" "}
                    <span className="text-muted-foreground">
                      to {fmt(l.shockPrice)}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {l.filled}
                  </td>
                  <td className="px-2 py-2.5 text-right font-medium tabular-nums">
                    {fmtMs(l.latencyMs)}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">
                    {fmt(l.bonus)}
                  </td>
                  <td className="px-4 py-2.5">
                    <Txs l={l} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
