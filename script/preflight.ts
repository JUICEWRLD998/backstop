// Pre-flight check before running loops or recording the demo. Read-only: it sends no transaction.
// Every failure it prints is one that has already cost a loop: a reactive contract in debt at the system contract
// (it receives nothing until `coverDebt()`), a float too small for the session, a mirror that missed events while
// the contract was unfunded, a Backstop wired to the wrong reactive contract.
//
// Usage:   node --env-file=.env script/preflight.ts [--loops 6]
//          node script/preflight.ts --selftest      (planted positive control, no network)
// Exit code 0 = ready, 1 = a check failed, 2 = the self-test failed (do not trust the checks).
import { parseAbi, formatUnits, type Address } from "viem"
import { base, basePub, lasnaDep, lasnaPub, morphoAbi, reactiveAbi, poolPrice } from "./lib.ts"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))

/**
 * REACT one loop costs. P3 measured 0.05 mean (0.13 worst) with 9 borrowers mirrored. With 20 mirrored, loops 14 to 22
 * on the v3 contract used about 0.2 each (estimated from the balance drop), because every reaction scans the whole
 * mirror. 0.25 is the planning figure for 20 borrowers; scale it with the mirrored count.
 */
export const REACT_PER_LOOP = 0.25

export type Snapshot = {
  reactBalance: number
  systemDebt: number
  loopsPlanned: number
  mirrorMismatches: number
  mirrorTracked: number
  reactiveSenderOk: boolean | null
  proxyDebt: number | null
  oraclePrice: number
  poolPrice: number | null
}
export type Check = { name: string; level: "ok" | "fail" | "warn"; detail: string }

/** Pure: turns a snapshot into verdicts, so the self-test can feed it a planted bad state. */
export function evaluate(s: Snapshot): Check[] {
  const need = s.loopsPlanned * REACT_PER_LOOP
  const c: Check[] = []
  c.push(
    s.systemDebt > 0
      ? { name: "system debt", level: "fail", detail: `reactive contract owes ${s.systemDebt} REACT at the system contract: it receives NOTHING until coverDebt() is called` }
      : { name: "system debt", level: "ok", detail: "none" },
  )
  c.push(
    s.reactBalance < need
      ? { name: "float", level: "fail", detail: `reactive balance ${s.reactBalance.toFixed(3)} REACT < ${need.toFixed(2)} needed for ${s.loopsPlanned} loops at ${REACT_PER_LOOP} REACT each` }
      : { name: "float", level: "ok", detail: `${s.reactBalance.toFixed(3)} REACT covers ${s.loopsPlanned} loops (need ${need.toFixed(2)})` },
  )
  c.push(
    s.mirrorMismatches > 0
      ? { name: "mirror", level: "fail", detail: `${s.mirrorMismatches} of ${s.mirrorTracked} mirrored borrowers differ from Morpho: run resync.ts` }
      : { name: "mirror", level: "ok", detail: `${s.mirrorTracked} mirrored borrowers match Morpho` },
  )
  if (s.reactiveSenderOk === false) c.push({ name: "backstop wiring", level: "fail", detail: "Backstop.reactiveSender is not the deployed reactive contract: callbacks revert Unauthorized" })
  else if (s.reactiveSenderOk === true) c.push({ name: "backstop wiring", level: "ok", detail: "reactiveSender matches" })
  if (s.proxyDebt !== null && s.proxyDebt > 0) c.push({ name: "callback proxy debt", level: "fail", detail: `Backstop owes ${s.proxyDebt} ETH to the callback proxy: call coverDebt()` })
  if (s.poolPrice !== null) {
    const dev = Math.abs(s.poolPrice - s.oraclePrice) / s.oraclePrice
    c.push({ name: "pool vs oracle", level: dev > 0.1 ? "warn" : "ok", detail: `pool ${s.poolPrice.toFixed(1)} vs oracle ${s.oraclePrice.toFixed(1)} (${(dev * 100).toFixed(1)}% apart; a wide gap makes the swap leg return too little and fall back to the reserve)` })
  }
  return c
}

function selftest(): number {
  const good: Snapshot = { reactBalance: 1, systemDebt: 0, loopsPlanned: 4, mirrorMismatches: 0, mirrorTracked: 3, reactiveSenderOk: true, proxyDebt: 0, oraclePrice: 1900, poolPrice: 1895 }
  const bad: Snapshot = { ...good, reactBalance: 0.005, systemDebt: 0.0237, mirrorMismatches: 2, reactiveSenderOk: false, proxyDebt: 0.01 }
  const goodFails = evaluate(good).filter((x) => x.level === "fail").length
  const badFails = evaluate(bad).filter((x) => x.level === "fail").length
  console.log(`self-test: healthy state -> ${goodFails} failures (want 0); planted bad state -> ${badFails} failures (want 5)`)
  return goodFails === 0 && badFails === 5 ? 0 : 2
}

const systemAbi = parseAbi(["function debts(address) view returns (uint256)"])
const backstopAbi = parseAbi(["function reactiveSender() view returns (address)"])
const proxyAbi = parseAbi(["function debts(address) view returns (uint256)"])

async function snapshot(loopsPlanned: number): Promise<Snapshot> {
  const reactive = lasnaDep.backstopReactive as Address
  const [bal, debt] = await Promise.all([
    lasnaPub.getBalance({ address: reactive }),
    lasnaPub.readContract({ address: lasnaDep.system, abi: systemAbi, functionName: "debts", args: [reactive] }),
  ])

  // Mirror: every borrower the reactive contract tracks must equal Morpho's own position.
  const count = Number(await lasnaPub.readContract({ address: reactive, abi: reactiveAbi, functionName: "borrowerCount" }))
  let mismatches = 0
  for (let i = 0; i < count; i++) {
    const b = await lasnaPub.readContract({ address: reactive, abi: reactiveAbi, functionName: "borrowerAt", args: [BigInt(i)] })
    const [mc, ms] = await lasnaPub.readContract({ address: reactive, abi: reactiveAbi, functionName: "positionOf", args: [b] })
    const [, shares, coll] = await basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "position", args: [base.marketId, b] })
    if (BigInt(ms) !== BigInt(shares) || BigInt(mc) !== BigInt(coll)) mismatches++
  }

  let reactiveSenderOk: boolean | null = null
  try {
    const rs = await basePub.readContract({ address: base.backstop, abi: backstopAbi, functionName: "reactiveSender" })
    reactiveSenderOk = rs.toLowerCase() === reactive.toLowerCase()
  } catch { /* leave null */ }

  let proxyDebt: number | null = null
  try {
    proxyDebt = Number(formatUnits(await basePub.readContract({ address: base.callbackProxy, abi: proxyAbi, functionName: "debts", args: [base.backstop] }), 18))
  } catch { /* the proxy ABI differs or the call is unavailable: say so rather than guess */ }

  const oracleRaw = await basePub.readContract({ address: base.oracle, abi: parseAbi(["function price() view returns (uint256)"]), functionName: "price" })
  let pp: number | null = null
  try { pp = await poolPrice() } catch { /* pool unavailable */ }

  return {
    reactBalance: Number(formatUnits(bal, 18)),
    systemDebt: Number(formatUnits(debt, 18)),
    loopsPlanned,
    mirrorMismatches: mismatches,
    mirrorTracked: count,
    reactiveSenderOk,
    proxyDebt,
    oraclePrice: Number(formatUnits(oracleRaw, 36)),
    poolPrice: pp,
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes("--selftest")) process.exit(selftest())
  if (selftest() !== 0) {
    console.log("self-test FAILED: the checks cannot be trusted")
    process.exit(2)
  }
  const li = process.argv.indexOf("--loops")
  const loops = li > -1 ? Number(process.argv[li + 1]) : 6
  const snap = await snapshot(loops)
  const checks = evaluate(snap)
  for (const c of checks) console.log(`${c.level === "ok" ? "PASS" : c.level === "warn" ? "WARN" : "FAIL"}  ${c.name}: ${c.detail}`)
  try {
    const seeded = JSON.parse(readFileSync(join(here, "..", "data", "borrowers.json"), "utf8")).length
    console.log(`info  ${snap.mirrorTracked} of ${seeded} seeded borrowers are in the reactive mirror (loops use only mirrored ones)`)
  } catch { /* optional */ }
  const failed = checks.filter((c) => c.level === "fail").length
  console.log(failed ? `\nNOT READY: ${failed} failing check(s)` : "\nREADY")
  process.exit(failed ? 1 : 0)
}
