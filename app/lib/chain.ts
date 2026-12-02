import {
  createPublicClient,
  http,
  parseAbi,
  formatUnits,
  type Address,
  type Hex,
} from "viem"
import { baseSepolia } from "viem/chains"
import { BASE_SEPOLIA } from "./deployments"

export const client = createPublicClient({
  chain: baseSepolia,
  transport: http(BASE_SEPOLIA.rpc),
})

const morphoAbi = parseAbi([
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
])
const oracleAbi = parseAbi(["function price() view returns (uint256)"])

const ORACLE_PRICE_SCALE = BigInt(10) ** BigInt(36)
const WAD = BigInt(10) ** BigInt(18)

export type MarketSnapshot = {
  block: bigint
  totalSupply: number
  totalBorrow: number
  utilization: number
  price: number
  collateral: number
  debt: number
  /** collateral value x LLTV / debt. Below 1 the position is liquidatable. Null when there is no debt. */
  health: number | null
}

const n = (v: bigint) => Number(formatUnits(v, 18))

export async function readSnapshot(): Promise<MarketSnapshot> {
  const id = BASE_SEPOLIA.marketId as Hex
  const [block, m, p, price] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({
      address: BASE_SEPOLIA.morpho,
      abi: morphoAbi,
      functionName: "market",
      args: [id],
    }),
    client.readContract({
      address: BASE_SEPOLIA.morpho,
      abi: morphoAbi,
      functionName: "position",
      args: [id, BASE_SEPOLIA.borrower as Address],
    }),
    client.readContract({
      address: BASE_SEPOLIA.oracle,
      abi: oracleAbi,
      functionName: "price",
    }),
  ])
  const [totalSupplyAssets, , totalBorrowAssets, totalBorrowShares] = m
  const [, borrowShares, collateral] = p

  // Morpho's virtual-share conversion, rounded up like its own health check.
  const denom = totalBorrowShares + BigInt(1000000)
  const debt =
    borrowShares === BigInt(0)
      ? BigInt(0)
      : (borrowShares * (totalBorrowAssets + BigInt(1)) + denom - BigInt(1)) /
        denom
  const maxBorrow =
    (((collateral * price) / ORACLE_PRICE_SCALE) * BASE_SEPOLIA.lltv) / WAD

  return {
    block,
    totalSupply: n(totalSupplyAssets),
    totalBorrow: n(totalBorrowAssets),
    utilization:
      totalSupplyAssets === BigInt(0)
        ? 0
        : Number((totalBorrowAssets * BigInt(10000)) / totalSupplyAssets) / 100,
    price: Number(formatUnits(price, 36)),
    collateral: n(collateral),
    debt: n(debt),
    health:
      debt === BigInt(0)
        ? null
        : Number((maxBorrow * BigInt(10000)) / debt) / 10000,
  }
}
