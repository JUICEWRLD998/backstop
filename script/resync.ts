// Reloads the reactive contract's position mirror from Morpho's current state (owner-only `seed`). Use after the
// reactive contract ran out of REACT and dropped events, or to bootstrap a market that already has positions.
// Run it while the market is quiet. REACT is paid per borrower written, so pass the seed indices you care about.
// Usage: node --env-file=.env script/resync.ts [comma-separated indices from data/borrowers.json, default: all known]
import { readFileSync } from "node:fs"
import { createWalletClient, http, parseAbi, type Address } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { base, basePub, lasna, lasnaPub, lasnaDep, LASNA_RPC, morphoAbi, oracleAbi, reactiveAbi, deployer } from "./lib.ts"

const seedAbi = parseAbi([
  "function seed(uint256 totalBorrowAssets_, uint256 totalBorrowShares_, uint256 price_, address[] borrowers, uint128[] collaterals, uint128[] shares)",
])
const { pk } = deployer()
const wallet = createWalletClient({ account: privateKeyToAccount(pk), chain: lasna, transport: http(LASNA_RPC) })

const n = Number(await lasnaPub.readContract({ address: lasnaDep.backstopReactive, abi: reactiveAbi, functionName: "borrowerCount" }))
const known = new Set<Address>()
for (let i = 0; i < n; i++) known.add(await lasnaPub.readContract({ address: lasnaDep.backstopReactive, abi: reactiveAbi, functionName: "borrowerAt", args: [BigInt(i)] }))
const seeded = JSON.parse(readFileSync(new URL("../data/borrowers.json", import.meta.url), "utf8")) as { i: number; address: Address }[]
const only = process.argv[2]?.split(",").map(Number)
if (only) known.clear()
for (const b of seeded) if (!only || only.includes(b.i)) known.add(b.address)

const block = await basePub.getBlockNumber()
const [m, price] = await Promise.all([
  basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "market", args: [base.marketId], blockNumber: block }),
  basePub.readContract({ address: base.oracle, abi: oracleAbi, functionName: "price", blockNumber: block }),
])
const list = [...known]
const pos = await Promise.all(list.map((a) => basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "position", args: [base.marketId, a], blockNumber: block })))
const hash = await wallet.writeContract({
  address: lasnaDep.backstopReactive,
  abi: seedAbi,
  functionName: "seed",
  args: [BigInt(m[2]), BigInt(m[3]), price, list, pos.map((p) => BigInt(p[2]) as unknown as bigint) as unknown as readonly bigint[], pos.map((p) => BigInt(p[1])) as unknown as readonly bigint[]],
})
await lasnaPub.waitForTransactionReceipt({ hash })
console.log(`reseeded ${list.length} borrowers from Base Sepolia block ${block}, seed tx ${hash}`)
