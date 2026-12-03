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

/* ---------- position maintenance (used by the seeder and the loop runner) ---------- */

export const POOL = "0xdf31C635012BE04b55ca0ED4E4371da39B348DA6" as Address // Uniswap v3 bCOLL/bLOAN 0.3%, P2 deployment
export const POOL_FEE = 3000
export const BASE_PRICE = 2000n * ORACLE_SCALE
export const COLLATERAL_PER_BORROWER = 1n * WAD

const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool)"])
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) returns (uint256)",
])

export type Wallet = ReturnType<typeof deployer>["wallet"]

/** Pool price of one collateral token, in loan tokens (a plain number, for display and the rebalance check). */
export async function poolPrice(): Promise<number> {
  const [sqrtP] = await basePub.readContract({ address: POOL, abi: poolAbi, functionName: "slot0" })
  const ratio = (Number(sqrtP) / 2 ** 96) ** 2 // token1 per token0
  const collIsToken0 = BigInt(base.collateralToken) < BigInt(base.loanToken)
  return collIsToken0 ? ratio : 1 / ratio
}

/** Sends a transaction and waits for it. Returns the receipt. */
export async function send(wallet: Wallet, req: Parameters<Wallet["writeContract"]>[0]) {
  const hash = await wallet.writeContract(req)
  const receipt = await basePub.waitForTransactionReceipt({ hash })
  if (receipt.status !== "success") throw new Error(`tx reverted: ${hash}`)
  return receipt
}

export async function debtAssets(borrower: Address): Promise<{ debt: bigint; collateral: bigint }> {
  const [m, p] = await Promise.all([
    basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "market", args: [base.marketId] }),
    basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "position", args: [base.marketId, borrower] }),
  ])
  const debt = (BigInt(p[1]) * (BigInt(m[2]) + 1n)) / (BigInt(m[3]) + 1_000_000n)
  return { debt, collateral: BigInt(p[2]) }
}

/**
 * Brings `borrower` to `ltv` (a fraction of the collateral value at the base price) with COLLATERAL_PER_BORROWER of
 * collateral. The deployer key does the work on the borrower's behalf (the borrower authorized it once), so borrowers
 * need no gas. Returns the transaction hashes sent.
 */
export async function openPosition(wallet: Wallet, borrower: Address, ltv: number): Promise<Hex[]> {
  const hashes: Hex[] = []
  await ensureAllowances(wallet)
  const { debt, collateral } = await debtAssets(borrower)
  if (collateral < COLLATERAL_PER_BORROWER) {
    const need = COLLATERAL_PER_BORROWER - collateral
    hashes.push((await send(wallet, { address: base.collateralToken, abi: erc20Abi, functionName: "mint", args: [wallet.account.address, need] })).transactionHash)
    hashes.push((await send(wallet, { address: base.morpho, abi: morphoAbi, functionName: "supplyCollateral", args: [marketParams, need, borrower, "0x"] })).transactionHash)
  }
  const target = (COLLATERAL_PER_BORROWER * 2000n * BigInt(Math.round(ltv * 1e6))) / 1_000_000n
  if (debt + WAD < target) {
    hashes.push((await send(wallet, { address: base.morpho, abi: morphoAbi, functionName: "borrow", args: [marketParams, target - debt, 0n, borrower, wallet.account.address] })).transactionHash)
  }
  return hashes
}

/**
 * Seized collateral is sold into the Uniswap pool and drags its price down. Buy collateral back with freshly minted
 * loan tokens (a free mock) until the pool is back near the base oracle price, so every loop is liquidated on the same
 * footing. Returns the number of swaps sent.
 */
export async function rebalancePool(wallet: Wallet, targetPrice = 1900): Promise<number> {
  let swaps = 0
  for (let i = 0; i < 6; i++) {
    const p = await poolPrice()
    if (p >= targetPrice * 0.995) break
    const amountIn = BigInt(Math.ceil((targetPrice - p) * 400)) * WAD // ~ depth of the 1000-token pool, generous
    await send(wallet, { address: base.loanToken, abi: erc20Abi, functionName: "mint", args: [wallet.account.address, amountIn] })
    await send(wallet, { address: base.loanToken, abi: erc20Abi, functionName: "approve", args: [base.swapRouter, amountIn] })
    await send(wallet, {
      address: base.swapRouter,
      abi: routerAbi,
      functionName: "exactInputSingle",
      args: [{ tokenIn: base.loanToken, tokenOut: base.collateralToken, fee: POOL_FEE, recipient: wallet.account.address, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    })
    swaps++
  }
  return swaps
}

let allowancesOk = false
/** One-time max approvals: collateral to Morpho (supplyCollateral). Loan token approvals are per rebalance swap. */
async function ensureAllowances(wallet: Wallet) {
  if (allowancesOk) return
  const allowanceAbi = parseAbi(["function allowance(address,address) view returns (uint256)"])
  const a = await basePub.readContract({ address: base.collateralToken, abi: allowanceAbi, functionName: "allowance", args: [wallet.account.address, base.morpho] })
  if (a < 2n ** 200n) await send(wallet, { address: base.collateralToken, abi: erc20Abi, functionName: "approve", args: [base.morpho, 2n ** 256n - 1n] })
  allowancesOk = true
}
