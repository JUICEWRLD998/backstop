// Polling-keeper baseline, computed from the same chain timestamps as data/loops.csv.
//
// A polling keeper cannot react before its next poll. For every loop we take the price block's timestamp, place the
// keeper's poll ticks on a fixed grid (interval I, phase taken from the price transaction hash so it is reproducible
// and uniform, not chosen by us), and add one measured Base Sepolia block time for the liquidation to be included.
//   baseline latency = (time from the price block to the next poll tick) + one block time
// Intervals: 3 blocks (3 x the measured block time: the best a block-synchronised keeper can do), 10 s (a typical
// bot timer, an assumption) and 20 min (a scanner on a slow timer, an assumption).
// This is a MODEL on measured timestamps, not a live keeper; the README says so.
// Usage: node script/baseline.ts
import { createPublicClient, http } from "viem"
import { readLoops, stats } from "./latency.ts"

const client = createPublicClient({ transport: http("https://sepolia.base.org") })

async function measuredBlockTimeMs(): Promise<number> {
  const head = await client.getBlock()
  const old = await client.getBlock({ blockNumber: head.number - 1000n })
  return ((Number(head.timestamp) - Number(old.timestamp)) * 1000) / 1000 // ms per block over 1000 blocks
}

const rows = readLoops()
const blockMs = await measuredBlockTimeMs()

function baselineMs(r: Record<string, string>, intervalMs: number): number {
  const phase = Number(BigInt(r.price_tx) % BigInt(intervalMs))
  const sincePrevTick = (((Number(r.price_ms) - phase) % intervalMs) + intervalMs) % intervalMs
  const wait = intervalMs - sincePrevTick
  return wait + blockMs
}

const own = stats(rows.map((r) => Number(r.latency_ms)))
const fmt = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms.toFixed(0)} ms`)
console.log(`loops: ${rows.length}, measured Base Sepolia block time ${blockMs.toFixed(0)} ms (mean of last 1000 blocks)\n`)
console.log("| Liquidator | p50 | p95 | worst |")
console.log("|---|---|---|---|")
console.log(`| Backstop (measured, ${rows.length} loops) | ${fmt(own.p50)} | ${fmt(own.p95)} | ${fmt(own.max)} |`)
for (const [name, interval] of [
  [`Polling keeper, every 3 blocks (${(3 * blockMs).toFixed(0)} ms)`, 3 * blockMs],
  ["Polling keeper, every 10 s", 10_000],
  ["Polling scanner, every 20 min", 1_200_000],
] as const) {
  const s = stats(rows.map((r) => baselineMs(r, interval)))
  console.log(`| ${name} (model) | ${fmt(s.p50)} | ${fmt(s.p95)} | ${fmt(s.max)} |`)
}
