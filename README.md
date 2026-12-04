# Backstop

**A Morpho Blue liquidator with no keeper server and no keeper key.** A reactive contract on Reactive Lasna watches a
Morpho market on Base Sepolia. When the oracle price moves, it finds the borrowers who are now underwater and has a
contract on Base Sepolia liquidate them. Nothing runs on a server the author hosts.

Built for the Reactive Omni Buildathon, track **Every Second Counts**.
Author: Mustapha Fadhlullah, independent security researcher.

| | |
|---|---|
| Demo video (2:02) | [`demo/backstop-demo.mp4`](demo/backstop-demo.mp4), narration and screen plan in [`demo/script.md`](demo/script.md) |
| Live dashboard | https://backstop-mauve.vercel.app (reads the live testnet market; [screenshots below](#what-we-built-screenshots)) |
| Repository | https://github.com/JUICEWRLD998/backstop (public, MIT) |
| Reactive contract (Lasna) | `0x656f821E50679d720DF22C728dBf833659B06d44` |
| Destination contract (Base Sepolia) | `0x14Bd9228F5f3D0A7845fED399470b20B7f64F882` |
| Full-loop transaction hashes | [table below](#full-loop-transactions), all 66 in [`data/loops.csv`](data/loops.csv) |
| Reading order for a reviewer | [`AGENTS.md`](AGENTS.md): a file map, the claims, and the commands that check them |

Run it in three commands (needs [Foundry](https://getfoundry.sh) and Node 22+):

```shell
git clone https://github.com/JUICEWRLD998/backstop && cd backstop
forge build && forge test                        # 27 tests against forked Base Sepolia; dependencies are vendored in lib/
node script/latency.ts --verify                  # re-derives the latency table and resolves every loop hash on-chain
```

## In plain words

Think of a loan against collateral, like a pawn shop. You hand over something valuable, say 1 ETH, and borrow money
against it. If the ETH loses value and your loan gets too big compared with it, the shop must sell your ETH quickly
to get its money back. If nobody does that fast enough, the shop loses money. In DeFi this selling is called a
liquidation, and the lending protocol used here is Morpho Blue.

Today a bot called a keeper does it. Someone has to run that bot on a server, keep it online, and guard the wallet
key it signs with. If it goes down, bad loans pile up.

Backstop replaces the bot with a pair of smart contracts. One of them, on the Reactive network, watches the market
and wakes up the moment the price moves. It works out who is now in trouble and tells the second contract, on Base,
to sell their collateral and repay the loan. The second contract double-checks with Morpho before it does anything,
so a wrong alarm costs a little gas and nothing else. No server, no private key, no person who has to be awake.

What you can see in this project: a test market with 20 borrowers, 24 recorded runs in which the price was dropped
and Backstop liquidated the borrowers who went underwater about 1.6 seconds later, and a dashboard that shows all of
it with a link to every transaction.

## The problem

A lending market stays solvent only if someone liquidates unhealthy positions quickly. Today that someone is a keeper:
a bot that someone hosts, funds and keeps online, polling the chain or a node for positions that crossed the line. If
the bot is down, the market carries bad debt.

## What Backstop does

1. A reactive contract on Lasna is subscribed to six Morpho Blue event types for one market (`Borrow`, `Repay`,
   `SupplyCollateral`, `WithdrawCollateral`, `Liquidate`, `AccrueInterest`) and to the oracle's `PriceUpdated`. From
   those logs it keeps its own copy of every borrower's position.
2. When the price or accrued interest makes borrowers unhealthy, it asks the `Backstop` contract on Base Sepolia,
   through a Reactive callback, to liquidate up to 10 of them.
3. `Backstop` does not trust the request. It re-reads each position and the oracle from Morpho and liquidates only
   what Morpho itself calls unhealthy. A stale, duplicated or wrong request is a logged no-op.
4. It needs no capital. Morpho sends the seized collateral first, `Backstop` swaps it for the loan token on Uniswap v3
   inside Morpho's liquidation callback, and Morpho takes the repayment from that. If the swap fails, a loan-token
   reserve pays instead.
5. What is left is the liquidation bonus. It is supplied to one configured address as a Morpho supply position. It is
   not split across lenders.

```
Base Sepolia                                          Reactive Lasna
 DemoOracle.setPrice()  ── PriceUpdated log ───────▶  BackstopReactive.react()
 Morpho Borrow/Repay/... ─ event logs ─────────────▶    mirror of every borrower; finds unhealthy ones
                                                         │ requestCallbackV_1_0 (up to 10 borrowers)
 Backstop.liquidateBatch() ◀── callback proxy ───────────┘
   ├─ re-read position and price on Morpho
   └─ Morpho.liquidate() ─ callback ─▶ Uniswap v3 swap (or reserve) ─▶ bonus supplied to the beneficiary
```

## What we built (screenshots)

Live at https://backstop-mauve.vercel.app. Captured 2026-12-04 from the deployed site.

**Overview.** The test market, the 20 borrowers with a health bar each (below 1.00 a loan can be liquidated), whether
the reactive contract on Lasna is mirroring each one, and a live feed of fills.

![Overview: the market, 20 borrowers with health bars, coverage and live fills](docs/screenshots/dashboard-desktop.png)

The status column reads live chain state, so it can show a borrower as underwater or near the line while the market
waits for its next event; the reactive contract acts on the next price or market event it sees.

**Loops.** Every recorded run: the price shock, how many borrowers were liquidated, the latency, the bonus, and three
transaction links per row (price push, Lasna reaction, liquidation). The bars compare Backstop's measured median with
the modelled polling keepers.

![Loops: median 1.6 s, 24 loops, 32 borrowers liquidated, a comparison with polling keepers, and a transaction log](docs/screenshots/loops-desktop.png)

**On a phone.** The same overview at 390 px wide.

<img src="docs/screenshots/dashboard-phone.png" alt="Overview on a phone" width="260">

## Why it needs Reactive

The reactive contract does the whole detection job, and the destination contract only executes. Without Reactive, the
same system needs a server that listens to two event sources, a key that signs liquidation transactions, and someone
paying for both. With Reactive:

- **No server.** Nothing the author runs sits between the price update and the liquidation.
- **No key.** `Backstop.liquidateBatch` can be called only by the callback proxy, and only for the one configured
  reactive contract ([`Backstop.sol:126-130`](src/Backstop.sol)). There is no operator key to steal or lose.
- **The subscription is the product.** The seven subscriptions are in the reactive contract's constructor
  ([`BackstopReactive.sol:107-113`](src/BackstopReactive.sol)); the callback request is at
  [`BackstopReactive.sol:286`](src/BackstopReactive.sol).

## Measured result

24 live loops on Base Sepolia and Lasna (23 in swap mode, 1 with the swap leg disabled). One loop is a price push, a
reaction on Lasna and a liquidation on Base Sepolia. Time runs from the price block to the liquidation block, using
block timestamps, not block counts.

| | Median | 95th percentile | Min to max |
|---|---|---|---|
| Backstop (measured) | 1.6 s | 2.1 s | 0.6 s to 2.2 s |
| Keeper polling every 3 blocks (modelled) | 0.5 s | 0.8 s | |
| Keeper polling every 10 s (modelled) | 5.1 s | 9.2 s | |
| Scanner polling every 20 min (modelled) | 7.2 min | 18.7 min | |

The polling rows are a model on the same block timestamps, not a live keeper. **A fast keeper beats Backstop on
latency.** What Backstop removes is the keeper: nothing to host, no key to hold, nobody who has to be online.

32 borrowers were liquidated across the 24 loops. A longer run of 30 was planned and stopped at 22 when the reactive
contract ran out of REACT. Loops 23 to 30 timed out and recorded nothing. It was refilled for loops 23 and 24 and is dry again.
Reproduce the table with `node script/latency.ts` and check every hash with `node script/latency.ts --verify`.

## What is real and what is staged

**Real:** the contracts are deployed on public testnets. Every transaction hash in this repository resolves on-chain.
The liquidations are real calls to the real Morpho Blue deployment on Base Sepolia, and the swap leg is a real Uniswap
v3 pool.

**Staged:** the tokens are mocks. The Uniswap pool is ours, priced at about 1900. The oracle is a demo contract whose
price the deployer pushes by hand. The 20 borrowers are addresses created by a script. The loop runner is a script on
the author's machine that stages each price move; it is not part of the product. Nothing here has run against a real
oracle, real borrowers or real DEX liquidity.

## Deployed contracts

| Contract | Chain | Address |
|---|---|---|
| `Backstop` | Base Sepolia | `0x14Bd9228F5f3D0A7845fED399470b20B7f64F882` |
| `BackstopReactive` v3 (stale-price check; ran loops 13 to 24) | Lasna | `0x656f821E50679d720DF22C728dBf833659B06d44` |
| `BackstopReactive` v2 (ran loops 1 to 12; no longer the configured sender) | Lasna | `0xCC5934c45d2a12Ce6076e3dE641C747310835660` |
| `DemoOracle` | Base Sepolia | `0xF56bF17003859C13AF4004CbDbD210759EfAe9FF` |
| Loan token / collateral token (mocks) | Base Sepolia | `0x3da65E30d8D04230773Bc66A0275578d7b047EC7` / `0x88F7409Ce3109736200fE30B910eB0a89Beb8c19` |
| Morpho Blue (existing deployment) | Base Sepolia | `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb` |

Market id `0x0f8389cb63ee366355cb9a70dbb842d628ce0d431456bee3ae5a394e1769eafd`, LLTV 77%. All addresses are also in
[`deployments/`](deployments/). Base Sepolia addresses open on https://sepolia.basescan.org; Lasna transaction hashes
open on the Reactive explorer.

## Full-loop transactions

Each row is one loop: origin event, reaction, callback.

| Loop | Price push (Base Sepolia) | Reaction (Lasna) | Liquidation (Base Sepolia) | Latency |
|---|---|---|---|---|
| First run | `0xe9d0da137870954854d636356e5ad844c25b8cd3f12b0b21d93671edca50c6c5` | `0x432e514ebb94fa516b13757a62c6c8cec12c90dd76e8d5a0b5a150550060c871` | `0x0f242182d83a4be9440b06766e43ebfb4b7dbed3c73fd5fa5073ef86f8c3cfd4` | 1.4 s |
| Two borrowers in one callback | `0xe46f78174dd11b38725f132c39dae47c8619658bc10594f64b015fe2c83c1761` | `0xdc0efcd0305b6887873f8eb5412f785b3f1647ce0c5eaef5502d146fcd33623a` | `0x54ed829693ddd7e6b6ca98239878de6688c11667675833c58ea7fb89e4a70c57` | 0.8 s |
| Loop 1 | `0x3f204c51089ad09bfad1917e6dbdea406b356df610ef44aa9e7ecccbe04a7fde` | `0x96e9729244163e3ba65497e0bcc638e161f9bd32e1feb058b3b76aeee095d231` | `0x3bae8b1a1a0571b124cddf376be03925a18858d21ba98bfb5a10421b5c621aef` | 1.6 s |
| Loop 6 | `0xa11ed3288ba16bf157812fb19f321ed20173b8a2a976ffa54e79ce5613c607ce` | `0x675b781082321ded667e825aef195efb1ad0d5ae869c9aa061f262d3d7f6a839` | `0xa83ef09f67ffe8329b5c2d24a82f6190ec4e67dd3407737c603030a0d45a9d9c` | 1.8 s |
| Loop 12 | `0x4ab116bc25dba0e03945901ba3769a82e436eec8d395beaf7876ec1f47f23887` | `0xf988a4de657977dd8fa3efdd25397406246e30c76b7d6bf84a73481ac83597ed` | `0xd8477c82a30e6454d54c0586fe15e03edc71c2f9efae1287470b080201906ab9` | 1.0 s |

Details of the first two: [`P0.md`](P0.md), [`P2.md`](P2.md). Loop 13 in `data/loops.csv` ran with the swap leg disabled
(see the failure paths below); loops 13 to 24 ran on the v3 contract.

## Failure paths

Each path has a test and one live transaction.

| Failure | Behaviour | Test | Live transaction |
|---|---|---|---|
| Event storm | At most 10 borrowers per callback; the rest follow. Live: 11 underwater borrowers, all liquidated in 2 callbacks | `test_eventStormStaysBoundedAndEveryBorrowerIsCovered` | `0xfd205850571898a5cff5935f64740a57457ee2f3ffa6d04356e5388f4fca8361`, `0x7b7027739fd7d8208dc766bd2edb6f7dd866aee59b58eb626a0675b0cfa78f20` |
| Swap venue unavailable | Router unset: Morpho pulls the repayment from the reserve, fill logged as `Reserve` | `test_swapFailureFallsBackToReserve` | `0xc2f19b0e1de1830957d0874a248e12da79e377367c8508bc5e9ce038361f5e54` |
| Stale oracle | `setMaxPriceAge`: a scan on an older price emits `StalePrice` and requests nothing | `test_stalePriceSkipsTheScanLogsItAndResumesOnAFreshPrice` | `0x55891bceb23ca41cca3d11a65eb0e709c20fecc3da8f29f1581f0a6b12f2938b` |

The live storm also showed two redundant callbacks: the 10-block cooldown is shorter than the round trip, so
already-liquidated borrowers were requested again. `Backstop` re-checked Morpho and skipped them, so they cost gas and
REACT but did no harm. Details and limits: [`P5.md`](P5.md).

Other behaviours with tests: duplicate logs are applied once (`test_duplicateLogsAreIdempotent`), only the callback
proxy can call `liquidateBatch`, and the mirror matches Morpho after mixed activity
(`test_mirrorMatchesMorphoAfterMixedActivity`).

## Known limits

- **A fast keeper is faster.** The case for Backstop is "no keeper to host or fund", not speed.
- **The market is staged.** See "What is real and what is staged".
- **Who pays for REACT is unresolved.** Today the deployer does. A production answer, such as converting a share of
  the bonus into REACT, is not built.
- **The reactive contract goes silent when it runs dry** (it did, on the first attempt at loops 23 to 30). Cost per loop was about 0.05 REACT with
  9 borrowers mirrored and about 0.2 REACT with 20, because each reaction scans every mirrored borrower. The second
  figure is estimated from the balance drop over 9 loops, not from per-transaction receipts. Two later loops after a refill used about 0.13 and 0.15 REACT (balance 0.298 to 0.172 to 0.019); the contract is dry again as of 2026-12-04 and needs a refill and `coverDebt()` before more loops. A dry contract needs
  `coverDebt()` and a resync. Sizing: [`docs/float-sizing.md`](docs/float-sizing.md). Check before use:
  `node --env-file=.env script/preflight.ts`.
- **The bonus goes to one configured address,** not to all lenders. Morpho has no pro-rata donation function.
- **One market per reactive contract.** A market with earlier positions needs a one-time `seed`.
- **The oracle is a demo push oracle.** A Chainlink market would subscribe to the feed's `AnswerUpdated` event.
- **Not audited.** The mirror can be wrong. That only wastes a callback, because the destination re-checks every position.
- A design for a 2 s first look on the liquidation (not built): [`docs/grace-window.md`](docs/grace-window.md).

## Repository layout

- `src/Backstop.sol`: destination liquidator (callback proxy only, re-checks health on Morpho).
- `src/BackstopReactive.sol`: reactive contract on Lasna (mirror, batching, cooldown, stale-price check).
- `src/lib/HealthMath.sol`: Morpho's health and liquidation arithmetic, used by both contracts.
- `src/DemoOracle.sol`, `src/mocks/MockERC20.sol`: demo market inputs on testnet.
- `test/`: 27 fork tests against the real Morpho Blue and Uniswap v3 on Base Sepolia.
- `script/`: deployment, seeding, the loop runner, the latency and polling-baseline harness, `preflight.ts`.
- `deployments/`: deployed addresses. `data/`: loop records. `docs/`: sizing and design notes.
- `app/`: Next.js dashboard that reads the live market and the recorded loops. Hosted at https://backstop-mauve.vercel.app; to run it
  locally: `cd app && npm install && npm run dev`.
- `docs/screenshots/`: the images used in this README.
- `P0.md`, `P2.md`, `P3.md`, `P5.md`: build notes with the transaction hashes for each stage.

## Deploy it yourself

```shell
cp .env.example .env     # DEPLOYER_PRIVATE_KEY (testnet only)
forge script script/DeployBase.s.sol --rpc-url base_sepolia --broadcast
forge script script/DeployLasna.s.sol --rpc-url lasna --broadcast
# then Backstop.setReactiveSender(<reactive address>), fund the reactive contract with REACT, run script/preflight.ts
```

## License

MIT, see [`LICENSE`](LICENSE).
