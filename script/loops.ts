// P3 loop runner. One loop = reset the demo oracle to 2000, restore every borrower to its seeded LTV, shock the price
// down, then wait for the reactive contract (Lasna) and the Backstop (Base Sepolia) to liquidate without any server of
// ours. Each loop appends one row of chain data to data/loops.csv: three transaction hashes and three block times.
//
// Usage: node --env-file=.env script/loops.ts [loops]   (default 32; resumable, it appends)
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { type Address, type Hex } from "viem"
import {
  base, basePub, lasnaPub, lasnaDep, backstopAbi, reactiveAbi, oracleAbi, deployer, openPosition, rebalancePool,
  send, sleep, baseBlockMs, lasnaBlockMs, poolPrice, ORACLE_SCALE, BASE_PRICE,
} from "./lib.ts"

const here = dirname(fileURLToPath(import.meta.url))
const CSV = join(here, "..", "data", "loops.csv")
const HEADER = [
  "loop", "market", "shock_pct", "shock_price", "filled", "callbacks", "gas_limit",
  "price_tx", "lasna_tx", "liq_tx", "price_block", "liq_block",
  "price_ms", "lasna_ms", "liq_ms", "latency_ms", "pool_price",
].join(",")

const TOTAL = Number(process.argv[2] ?? 32)
// Every Lasna reaction costs REACT (about 0.01 each), so loops use small shocks that liquidate one or two of the
// highest-LTV borrowers. POOL lists the seed indices the reactive mirror watches (see resync.ts).
const POOL = (process.env.POOL ?? "17,18,19").split(",").map(Number)
const SHOCKS = [0.02, 0.03, 0.02, 0.025, 0.03, 0.02]
const { wallet } = deployer()

const borrowers = (
  JSON.parse(readFileSync(join(here, "..", "data", "borrowers.json"), "utf8")) as {
    i: number
    address: Address
    targetLtv: number
  }[]
).filter((b) => POOL.includes(b.i))

if (!existsSync(CSV)) writeFileSync(CSV, HEADER + "\n")
const done = readFileSync(CSV, "utf8").trim().split("\n").length - 1

async function restore() {
  // oracle back to 2000 (this is itself a PriceUpdated the reactive contract reacts to: nothing is unhealthy)
  const price = await basePub.readContract({ address: base.oracle, abi: oracleAbi, functionName: "price" })
  if (price !== BASE_PRICE) await send(wallet, { address: base.oracle, abi: oracleAbi, functionName: "setPrice", args: [BASE_PRICE] })
  let txs = 0
  for (const b of borrowers) txs += (await openPosition(wallet, b.address, b.targetLtv)).length
  const swaps = await rebalancePool(wallet)
  return { txs, swaps }
}

async function waitFilled(fromBlock: bigint, timeoutMs: number) {
  const t0 = Date.now()
  let lastCount = 0
  let stableSince = Date.now()
  const logs: Awaited<ReturnType<typeof basePub.getLogs<(typeof backstopAbi)[0]>>> = []
  let scanned = fromBlock - 1n
  while (Date.now() - t0 < timeoutMs) {
    // the public RPC caps eth_getLogs at 200 blocks (40 s of Base Sepolia), so scan forward in chunks
    const head = await basePub.getBlockNumber()
    while (scanned < head) {
      const from = scanned + 1n
      const to = from + 149n < head ? from + 149n : head
      logs.push(...(await basePub.getLogs({ address: base.backstop, event: backstopAbi[0], fromBlock: from, toBlock: to })))
      scanned = to
    }
    if (logs.length !== lastCount) {
      lastCount = logs.length
      stableSince = Date.now()
    }
    // callbacks are batched, so wait until no new Filled has appeared for 6 s
    if (logs.length > 0 && Date.now() - stableSince > 6000) return logs
    await sleep(1000)
  }
  return []
}

async function findLasna(originBlock: bigint, timeoutMs: number) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    const head = await lasnaPub.getBlockNumber()
    const logs = await lasnaPub.getLogs({
      address: lasnaDep.backstopReactive,
      event: reactiveAbi[1],
      args: { originBlock },
      fromBlock: head > 5000n ? head - 5000n : 0n,
      toBlock: "latest",
    })
    if (logs.length) return logs
    await sleep(2000)
  }
  return []
}

for (let n = done; n < TOTAL; n++) {
  const shock = SHOCKS[n % SHOCKS.length]
  const shockPrice = (BASE_PRICE * BigInt(Math.round((1 - shock) * 10000))) / 10000n
  const prep = await restore()
  await sleep(25_000) // let the reactive contract's per-borrower cooldown (10 origin blocks) pass

  const receipt = await send(wallet, { address: base.oracle, abi: oracleAbi, functionName: "setPrice", args: [shockPrice] })
  const priceBlock = receipt.blockNumber
  const priceMs = await baseBlockMs(priceBlock)

  const filled = await waitFilled(priceBlock, 90_000)
  if (!filled.length) {
    console.log(`loop ${n + 1}: TIMEOUT, no Filled within 90 s (price tx ${receipt.transactionHash})`)
    continue
  }
  const liqTx = filled[0].transactionHash as Hex
  const liqBlock = filled[0].blockNumber
  const liqMs = await baseBlockMs(liqBlock)
  const callbacks = new Set(filled.map((l) => l.transactionHash)).size

  const lasnaLogs = await findLasna(priceBlock, 60_000)
  const lasnaTx = (lasnaLogs[0]?.transactionHash ?? "") as string
  const gasLimit = lasnaLogs[0]?.args.gasLimit ?? 0n
  const lasnaMs = lasnaLogs[0] ? await lasnaBlockMs(lasnaLogs[0].blockNumber) : 0

  const pp = await poolPrice()
  const row = [
    n + 1, "demo", (shock * 100).toFixed(0), (Number(shockPrice) / Number(ORACLE_SCALE)).toFixed(2), filled.length, callbacks, gasLimit,
    receipt.transactionHash, lasnaTx, liqTx, priceBlock, liqBlock,
    priceMs, lasnaMs, liqMs, liqMs - priceMs, pp.toFixed(2),
  ].join(",")
  appendFileSync(CSV, row + "\n")
  console.log(`loop ${n + 1}/${TOTAL} shock ${(shock * 100).toFixed(0)}% filled ${filled.length} callbacks ${callbacks} latency ${liqMs - priceMs} ms (prep ${prep.txs} tx, ${prep.swaps} swaps)`)
}
console.log("done")
