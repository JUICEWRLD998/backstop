// Exports the data the dashboard shows into app/data/ (the Vercel root is app/, so it cannot read ../data).
// Every number comes from data/loops.csv or from Filled events read at each loop's liquidation block.
// Usage: node --env-file=.env script/export-ui.ts
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { formatUnits, parseAbiItem } from "viem"
import { basePub, base } from "./lib.ts"
import { readLoops, stats } from "./latency.ts"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "..", "app", "data")
mkdirSync(out, { recursive: true })

const filled = parseAbiItem(
  "event Filled(bytes32 indexed id, address indexed borrower, uint256 seizedAssets, uint256 repaidAssets, uint256 bonusSupplied, uint8 mode, uint256 timestamp)",
)

const head = await basePub.getBlock()
const old = await basePub.getBlock({ blockNumber: head.number - 1000n })
const blockMs = ((Number(head.timestamp) - Number(old.timestamp)) * 1000) / 1000

function baselineMs(priceTx: string, priceMs: number, intervalMs: number): number {
  const phase = Number(BigInt(priceTx) % BigInt(intervalMs))
  const since = (((priceMs - phase) % intervalMs) + intervalMs) % intervalMs
  return intervalMs - since + blockMs
}

const n = (v: bigint) => Number(formatUnits(v, 18))
const rows = readLoops()
const loops = []
for (const r of rows) {
  const logs = await basePub.getLogs({
    address: base.backstop,
    event: filled,
    fromBlock: BigInt(r.liq_block),
    toBlock: BigInt(r.liq_block),
  })
  const mine = logs.filter((l) => l.args.id?.toLowerCase() === base.marketId.toLowerCase())
  const priceMs = Number(r.price_ms)
  loops.push({
    loop: Number(r.loop),
    shockPct: Number(r.shock_pct),
    shockPrice: Number(r.shock_price),
    priceTx: r.price_tx,
    lasnaTx: r.lasna_tx,
    liqTx: r.liq_tx,
    priceBlock: Number(r.price_block),
    liqBlock: Number(r.liq_block),
    priceMs,
    latencyMs: Number(r.latency_ms),
    filled: Number(r.filled),
    callbacks: Number(r.callbacks),
    seized: mine.reduce((a, l) => a + n(l.args.seizedAssets!), 0),
    repaid: mine.reduce((a, l) => a + n(l.args.repaidAssets!), 0),
    bonus: mine.reduce((a, l) => a + n(l.args.bonusSupplied!), 0),
    events: mine.length,
    pollMs3Blocks: baselineMs(r.price_tx, priceMs, 3 * blockMs),
    poll10s: baselineMs(r.price_tx, priceMs, 10_000),
    poll20min: baselineMs(r.price_tx, priceMs, 20 * 60_000),
  })
  console.log(`loop ${r.loop}: ${mine.length} Filled events at block ${r.liq_block}`)
}

const lat = stats(loops.map((l) => l.latencyMs))
const summary = {
  generatedAt: new Date().toISOString(),
  blockMs,
  loops: loops.length,
  latency: lat,
  poll3: stats(loops.map((l) => l.pollMs3Blocks)),
  poll10s: stats(loops.map((l) => l.poll10s)),
  poll20min: stats(loops.map((l) => l.poll20min)),
  borrowersLiquidated: loops.reduce((a, l) => a + l.filled, 0),
  repaid: loops.reduce((a, l) => a + l.repaid, 0),
  bonus: loops.reduce((a, l) => a + l.bonus, 0),
}
writeFileSync(join(out, "loops.json"), JSON.stringify({ summary, loops }, null, 2))
copyFileSync(join(here, "..", "data", "borrowers.json"), join(out, "borrowers.json"))
console.log(JSON.stringify(summary, null, 2))
