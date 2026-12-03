// Latency report from data/loops.csv. Prints p50 / p95 / min / max of the price-block to liquidation-block time, and
// with --verify checks that every transaction hash in the file resolves on the chain explorers' RPCs.
// Usage: node script/latency.ts [--verify]
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
export type Row = Record<string, string>

export function readLoops(): Row[] {
  const [head, ...lines] = readFileSync(join(here, "..", "data", "loops.csv"), "utf8").trim().split("\n")
  const cols = head.split(",")
  return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])))
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b)
  return { n: s.length, p50: percentile(s, 0.5), p95: percentile(s, 0.95), min: s[0], max: s[s.length - 1], mean: s.reduce((a, b) => a + b, 0) / s.length }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rows = readLoops()
  const lat = rows.map((r) => Number(r.latency_ms))
  const s = stats(lat)
  console.log(`loops: ${s.n}`)
  console.log(`price block -> liquidation block (Base Sepolia block timestamps, ms)`)
  console.log(`  p50 ${s.p50.toFixed(0)}  p95 ${s.p95.toFixed(0)}  min ${s.min}  max ${s.max}  mean ${s.mean.toFixed(0)}`)
  const filled = rows.reduce((a, r) => a + Number(r.filled), 0)
  console.log(`borrowers liquidated: ${filled} in ${rows.reduce((a, r) => a + Number(r.callbacks), 0)} callback transactions`)
  const missingLasna = rows.filter((r) => !r.lasna_tx).length
  if (missingLasna) console.log(`rows without a Lasna hash: ${missingLasna}`)

  if (process.argv.includes("--verify")) {
    const { createPublicClient, http } = await import("viem")
    const b = createPublicClient({ transport: http("https://sepolia.base.org") })
    const l = createPublicClient({ transport: http("https://lasna-rpc.rnk.dev/") })
    let ok = 0
    let bad = 0
    for (const r of rows) {
      for (const [client, key] of [[b, "price_tx"], [l, "lasna_tx"], [b, "liq_tx"]] as const) {
        try {
          const rc = await client.getTransactionReceipt({ hash: r[key] as `0x${string}` })
          rc.status === "success" ? ok++ : bad++
        } catch {
          bad++
          console.log(`  unresolved: loop ${r.loop} ${key} ${r[key]}`)
        }
      }
    }
    console.log(`hashes resolved: ${ok}, failed or missing: ${bad}`)
  }
}
