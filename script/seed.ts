// P3 seeder: 20 borrowers at spread LTVs on the demo market. Idempotent (re-running tops positions back up).
// Usage: node --env-file=.env script/seed.ts [count]
import { writeFileSync, existsSync, readFileSync } from "node:fs"
import { createWalletClient, http, formatEther, parseEther } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { baseSepolia } from "viem/chains"
import {
  base, basePub, borrowerKey, deployer, morphoAbi, oracleAbi, openPosition, send, BASE_RPC, BASE_PRICE,
} from "./lib.ts"

const COUNT = Number(process.argv[2] ?? 20)
const LTV_MIN = 0.52
const LTV_MAX = 0.76 // liquidation line is 0.77 at the base price of 2000
const { account, pk, wallet } = deployer()

const targets = Array.from({ length: COUNT }, (_, i) => Number((LTV_MIN + ((LTV_MAX - LTV_MIN) * i) / (COUNT - 1)).toFixed(4)))

// 1. The oracle must sit at the base price before positions are opened at a target LTV.
const price = await basePub.readContract({ address: base.oracle, abi: oracleAbi, functionName: "price" })
if (price !== BASE_PRICE) {
  const r = await send(wallet, { address: base.oracle, abi: oracleAbi, functionName: "setPrice", args: [BASE_PRICE] })
  console.log("oracle reset to 2000:", r.transactionHash)
}

const rows: { i: number; address: string; targetLtv: number }[] = []
for (let i = 0; i < COUNT; i++) {
  const key = borrowerKey(pk, i)
  const who = privateKeyToAccount(key)
  // 2. Borrower authorizes the deployer once (needs a few microether of gas for that single transaction).
  const authorized = await basePub.readContract({ address: base.morpho, abi: morphoAbi, functionName: "isAuthorized", args: [who.address, account.address] })
  if (!authorized) {
    const bal = await basePub.getBalance({ address: who.address })
    if (bal < parseEther("0.00001")) {
      const h = await wallet.sendTransaction({ to: who.address, value: parseEther("0.00002") })
      await basePub.waitForTransactionReceipt({ hash: h })
    }
    const bw = createWalletClient({ account: who, chain: baseSepolia, transport: http(BASE_RPC) })
    const h = await bw.writeContract({ address: base.morpho, abi: morphoAbi, functionName: "setAuthorization", args: [account.address, true] })
    await basePub.waitForTransactionReceipt({ hash: h })
  }
  // 3. Collateral and debt, paid and borrowed by the deployer on the borrower's behalf.
  const hashes = await openPosition(wallet, who.address, targets[i])
  rows.push({ i, address: who.address, targetLtv: targets[i] })
  console.log(`borrower ${i} ${who.address} ltv ${targets[i]} txs ${hashes.length}`)
}

writeFileSync(new URL("../data/borrowers.json", import.meta.url), JSON.stringify(rows, null, 2) + "\n")
console.log("deployer balance", formatEther(await basePub.getBalance({ address: account.address })), "ETH")
