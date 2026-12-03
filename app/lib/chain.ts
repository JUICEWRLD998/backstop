import {
  createPublicClient,
  defineChain,
  http,
  parseAbi,
  parseAbiItem,
  formatUnits,
  type Address,
  type Hex,
} from "viem"
import { baseSepolia } from "viem/chains"
import { BASE_SEPOLIA, LASNA } from "./deployments"
import borrowerList from "../data/borrowers.json"

// Server-side only: imported by app/api/state/route.ts. Browsers never talk to the RPCs directly.
const client = createPublicClient({
  chain: baseSepolia,
  transport: http(BASE_SEPOLIA.rpc),
})

const lasnaChain = defineChain({
  id: LASNA.chainId,
  name: "Reactive Lasna",
  nativeCurrency: { name: "REACT", symbol: "REACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
})
const lasna = createPublicClient({ chain: lasnaChain, transport: http() })

const morphoAbi = parseAbi([
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
])
const oracleAbi = parseAbi(["function price() view returns (uint256)"])
const reactiveAbi = parseAbi([
  "function borrowerCount() view returns (uint256)",
  "function borrowerAt(uint256 i) view returns (address)",
])
const filledEvent = parseAbiItem(
  "event Filled(bytes32 indexed id, address indexed borrower, uint256 seizedAssets, uint256 repaidAssets, uint256 bonusSupplied, uint8 mode, uint256 timestamp)",
)

const WAD = BigInt(10) ** BigInt(18)
const ORACLE_SCALE = BigInt(10) ** BigInt(36)
const n = (v: bigint) => Number(formatUnits(v, 18))

export type BorrowerStatus = "healthy" | "watch" | "liquidatable" | "liquidated" | "closed"

export type BorrowerRow = {
  index: number
  address: Address
  collateral: number
  debt: number
  /** collateral value x LLTV / debt. Below 1 the position is liquidatable. Null when there is no debt. */
  health: number | null
  status: BorrowerStatus
  /** Whether the reactive contract on Lasna holds this borrower in its position mirror. */
  covered: boolean
}

export type Fill = {
  txHash: Hex
  block: number
  borrower: Address
  repaid: number
  bonus: number
}

export type State = {
  block: number
  price: number
  totalSupply: number
  totalBorrow: number
  utilization: number
  lltv: number
  borrowers: BorrowerRow[]
  fills: Fill[]
  coveredCount: number | null
  at: number
}

let coverageCache: { at: number; set: Set<string> | null } = { at: 0, set: null }

/** Addresses the reactive contract mirrors. Cached for 30 s: it changes only when someone borrows or is resynced. */
async function readCoverage(): Promise<Set<string> | null> {
  if (Date.now() - coverageCache.at < 30_000) return coverageCache.set
  try {
    const count = await lasna.readContract({
      address: LASNA.backstopReactive,
      abi: reactiveAbi,
      functionName: "borrowerCount",
    })
    const addrs = await Promise.all(
      Array.from({ length: Number(count) }, (_, i) =>
        lasna.readContract({
          address: LASNA.backstopReactive,
          abi: reactiveAbi,
          functionName: "borrowerAt",
          args: [BigInt(i)],
        }),
      ),
    )
    coverageCache = { at: Date.now(), set: new Set(addrs.map((a) => a.toLowerCase())) }
  } catch {
    coverageCache = { at: Date.now(), set: coverageCache.set }
  }
  return coverageCache.set
}

export async function readState(): Promise<State> {
  const id = BASE_SEPOLIA.marketId as Hex
  const addrs = borrowerList.map((b) => b.address as Address)

  const [block, m, price, positions, coverage] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({ address: BASE_SEPOLIA.morpho, abi: morphoAbi, functionName: "market", args: [id] }),
    client.readContract({ address: BASE_SEPOLIA.oracle, abi: oracleAbi, functionName: "price" }),
    client.multicall({
      allowFailure: false,
      contracts: addrs.map((a) => ({
        address: BASE_SEPOLIA.morpho,
        abi: morphoAbi,
        functionName: "position" as const,
        args: [id, a] as const,
      })),
    }),
    readCoverage(),
  ])
  const [totalSupplyAssets, , totalBorrowAssets, totalBorrowShares] = m
  const denom = totalBorrowShares + BigInt(1000000)

  const borrowers: BorrowerRow[] = positions.map((p, i) => {
    const [, borrowShares, collateral] = p
    const debt =
      borrowShares === BigInt(0)
        ? BigInt(0)
        : (borrowShares * (totalBorrowAssets + BigInt(1)) + denom - BigInt(1)) / denom
    const maxBorrow = (((collateral * price) / ORACLE_SCALE) * BASE_SEPOLIA.lltv) / WAD
    const health = debt === BigInt(0) ? null : Number((maxBorrow * BigInt(10000)) / debt) / 10000
    let status: BorrowerStatus
    if (debt === BigInt(0)) status = collateral > BigInt(0) && collateral < WAD / BigInt(2) ? "liquidated" : "closed"
    else if (health! < 1) status = "liquidatable"
    else if (health! < 1.08) status = "watch"
    else status = "healthy"
    return {
      index: borrowerList[i].i,
      address: addrs[i],
      collateral: n(collateral),
      debt: n(debt),
      health,
      status,
      covered: coverage ? coverage.has(addrs[i].toLowerCase()) : false,
    }
  })

  // Recent Filled events: the public RPC caps eth_getLogs at 200 blocks, about 40 s on Base Sepolia.
  let fills: Fill[] = []
  try {
    const logs = await client.getLogs({
      address: BASE_SEPOLIA.backstop,
      event: filledEvent,
      fromBlock: block - BigInt(190),
      toBlock: block,
    })
    fills = logs
      .filter((l) => l.args.id?.toLowerCase() === id.toLowerCase())
      .map((l) => ({
        txHash: l.transactionHash as Hex,
        block: Number(l.blockNumber),
        borrower: l.args.borrower as Address,
        repaid: n(l.args.repaidAssets!),
        bonus: n(l.args.bonusSupplied!),
      }))
  } catch {
    fills = []
  }

  return {
    block: Number(block),
    price: Number(formatUnits(price, 36)),
    totalSupply: n(totalSupplyAssets),
    totalBorrow: n(totalBorrowAssets),
    utilization:
      totalSupplyAssets === BigInt(0) ? 0 : Number((totalBorrowAssets * BigInt(10000)) / totalSupplyAssets) / 100,
    lltv: Number(formatUnits(BASE_SEPOLIA.lltv, 18)),
    borrowers,
    fills,
    coveredCount: coverage ? borrowers.filter((b) => b.covered).length : null,
    at: Date.now(),
  }
}
