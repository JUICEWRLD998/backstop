// Shared helpers for the P3 scripts: chains, clients, ABIs, deployment records and market maths.
// Run with Node 24 (type stripping): node --env-file=.env script/<name>.ts
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  encodeAbiParameters,
  parseAbi,
  type Address,
  type Hex,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { baseSepolia } from "viem/chains"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "REACT", symbol: "REACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
})

export type Base = {
  morpho: Address
  irm: Address
  callbackProxy: Address
  swapRouter: Address
  loanToken: Address
  collateralToken: Address
  oracle: Address
  backstop: Address
  lltv: string
  marketId: Hex
  bonusBeneficiary: Address
}
export type LasnaDeployment = { system: Address; backstopReactive: Address }

export const base = JSON.parse(readFileSync(join(root, "deployments/base-sepolia.json"), "utf8")) as Base
export const lasnaDep = JSON.parse(readFileSync(join(root, "deployments/lasna.json"), "utf8")) as LasnaDeployment

export const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org"
export const LASNA_RPC = process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/"

export const basePub = createPublicClient({ chain: baseSepolia, transport: http(BASE_RPC) })
export const lasnaPub = createPublicClient({ chain: lasna, transport: http(LASNA_RPC) })

export function deployer() {
  const pk = process.env.DEPLOYER_PRIVATE_KEY as Hex | undefined
  if (!pk) throw new Error("DEPLOYER_PRIVATE_KEY missing (run with node --env-file=.env)")
  const account = privateKeyToAccount(pk)
  return { account, pk, wallet: createWalletClient({ account, chain: baseSepolia, transport: http(BASE_RPC) }) }
}

/** Borrower keys are derived from the deployer key, so the seeder and the loop runner agree without a key file. */
export function borrowerKey(pk: Hex, i: number): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "bytes32" }, { type: "string" }, { type: "uint256" }], [pk, "backstop-seed", BigInt(i)]),
  )
}

export const morphoAbi = parseAbi([
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function supplyCollateral((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, address onBehalf, bytes data)",
  "function borrow((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver) returns (uint256, uint256)",
  "function setAuthorization(address authorized, bool newIsAuthorized)",
  "function isAuthorized(address authorizer, address authorized) view returns (bool)",
  "function accrueInterest((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams)",
])
export const oracleAbi = parseAbi([
  "function price() view returns (uint256)",
  "function setPrice(uint256 newPrice)",
  "event PriceUpdated(uint256 price, uint256 timestamp)",
])
export const erc20Abi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
])
export const backstopAbi = parseAbi([
  "event Filled(bytes32 indexed id, address indexed borrower, uint256 seizedAssets, uint256 repaidAssets, uint256 bonusSupplied, uint8 mode, uint256 timestamp)",
  "event Skipped(bytes32 indexed id, address indexed borrower, uint8 reason, uint256 timestamp)",
  "event Failed(bytes32 indexed id, address indexed borrower, bytes reason, uint256 timestamp)",
])
export const reactiveAbi = parseAbi([
  "event PriceSeen(uint256 price)",
  "event Requested(uint256 indexed originBlock, uint256 borrowers, uint64 gasLimit)",
  "function borrowerCount() view returns (uint256)",
  "function borrowerAt(uint256 i) view returns (address)",
  "function positionOf(address borrower) view returns (uint128 collateral, uint128 borrowShares)",
  "function totalBorrowAssets() view returns (uint256)",
  "function totalBorrowShares() view returns (uint256)",
  "function callbacksRequested() view returns (uint256)",
])

export const marketParams = {
  loanToken: base.loanToken,
  collateralToken: base.collateralToken,
  oracle: base.oracle,
  irm: base.irm,
  lltv: BigInt(base.lltv),
} as const

export const WAD = 10n ** 18n
export const ORACLE_SCALE = 10n ** 36n

/** Morpho's own definition of a healthy position (borrowed <= maxBorrow), rounded the same way. */
export function isUnhealthy(args: {
  borrowShares: bigint
  collateral: bigint
  totalBorrowAssets: bigint
  totalBorrowShares: bigint
  price: bigint
}): boolean {
  const borrowed = (args.borrowShares * (args.totalBorrowAssets + 1n) + (args.totalBorrowShares + 1_000_000n) - 1n) /
    (args.totalBorrowShares + 1_000_000n)
  const maxBorrow = (((args.collateral * args.price) / ORACLE_SCALE) * marketParams.lltv) / WAD
  return maxBorrow < borrowed
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Block timestamp in milliseconds. Base Sepolia exposes `timestampMs`; fall back to seconds * 1000. */
export async function baseBlockMs(blockNumber: bigint): Promise<number> {
  const raw = (await basePub.request({
    method: "eth_getBlockByNumber",
    params: [`0x${blockNumber.toString(16)}`, false],
  })) as { timestamp: Hex; timestampMs?: Hex } | null
  if (!raw) throw new Error(`block ${blockNumber} not found`)
  return raw.timestampMs ? Number(BigInt(raw.timestampMs)) : Number(BigInt(raw.timestamp)) * 1000
}

export async function lasnaBlockMs(blockNumber: bigint): Promise<number> {
  const raw = (await lasnaPub.request({
    method: "eth_getBlockByNumber",
    params: [`0x${blockNumber.toString(16)}`, false],
  })) as { timestamp: Hex; timestampMs?: Hex } | null
  if (!raw) throw new Error(`lasna block ${blockNumber} not found`)
  return raw.timestampMs ? Number(BigInt(raw.timestampMs)) : Number(BigInt(raw.timestamp)) * 1000
}
