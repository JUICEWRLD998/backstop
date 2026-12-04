# Backstop

A reactive liquidator for Morpho Blue. When the oracle price moves, a reactive contract on Reactive Lasna finds the
borrowers who are now underwater and has a contract on Base Sepolia liquidate them. There is no keeper server and no
keeper key. Built for the Reactive Omni Buildathon, track Every Second Counts.

Author: Mustapha Fadhlullah, independent security researcher.

**Demo video:** _link added at submission._

## Measured result

22 live loops on Base Sepolia and Lasna (21 in swap mode, 1 with the swap leg disabled). Each loop is a price push, a
reaction on Lasna and a liquidation on Base Sepolia. Time is measured from the price block to the liquidation block,
using block timestamps.

| | Median | 95th percentile | Min to max |
|---|---|---|---|
| Backstop (measured) | 1.5 s | 1.8 s | 0.6 s to 2.2 s |
| Keeper polling every 3 blocks (modelled) | 0.5 s | 0.8 s | |
| Keeper polling every 10 s (modelled) | 5.1 s | 9.3 s | |
| Scanner polling every 20 min (modelled) | 7.2 min | 18.9 min | |

The polling rows are a model on the same block timestamps, not a live keeper. **A fast keeper beats Backstop on
latency.** What Backstop removes is the keeper: nothing to host, no key to hold, nobody who has to be online. 29 borrowers
were liquidated across the 22 loops. All 66 hashes in [`data/loops.csv`](data/loops.csv) resolve on-chain, and the
dashboard in [`app/`](app/) shows them. A longer run was planned (30 loops) but stopped at 22: the reactive contract ran
out of REACT, and loops 23 to 30 timed out without recording anything.

## What it does

A reactive contract on Lasna watches a Morpho Blue market on Base Sepolia (six Morpho event types plus the oracle's
`PriceUpdated`). It keeps its own copy of every borrower's position. When the price or accrued interest makes borrowers
unhealthy, it asks the `Backstop` contract on Base Sepolia, through the Reactive callback, to liquidate up to 10 of them.

`Backstop` does not trust the request. It re-reads each position and the oracle from Morpho and liquidates only what
Morpho itself calls unhealthy, so a stale, duplicated or wrong request is a no-op. It needs no capital: Morpho sends the
seized collateral first, `Backstop` swaps it for the loan token on Uniswap v3 inside Morpho's callback, and Morpho takes
the repayment from that. What is left is the liquidation bonus, which is supplied to one configured address as a Morpho
supply position (it is not split across lenders). If the swap fails, a loan-token reserve pays instead.

```
Base Sepolia                                          Reactive Lasna
 DemoOracle.setPrice()  ── PriceUpdated log ───────▶  BackstopReactive.react()
 Morpho Borrow/Repay/... ─ event logs ─────────────▶    mirror of every borrower; finds unhealthy ones
                                                         │ requestCallbackV_1_0 (up to 10 borrowers)
 Backstop.liquidateBatch() ◀── callback proxy ───────────┘
   ├─ re-read position and price on Morpho
   └─ Morpho.liquidate() ─ callback ─▶ Uniswap v3 swap (or reserve) ─▶ bonus supplied to the beneficiary
```

## What is real and what is staged

Real: the contracts are deployed on public testnets, every transaction hash in this repository resolves on-chain, and
the liquidations are real Morpho Blue calls. Staged: the tokens are mocks, the Uniswap pool is ours (priced at 1900),
the oracle is a demo contract whose price the deployer pushes by hand, and the 20 borrowers are addresses created by a
script. The loop runner is a script on the author's machine that stages each price move; it is not part of the product.
Nothing here has run against a real oracle, real borrowers or real DEX liquidity.

## Deployed contracts

| Contract | Chain | Address |
|---|---|---|
| `Backstop` | Base Sepolia | `0x14Bd9228F5f3D0A7845fED399470b20B7f64F882` |
| `BackstopReactive` v3 (stale-price check) | Lasna | `0x656f821E50679d720DF22C728dBf833659B06d44` |
| `BackstopReactive` v2 (ran loops 1 to 12) | Lasna | `0xCC5934c45d2a12Ce6076e3dE641C747310835660` |
| `DemoOracle` | Base Sepolia | `0xF56bF17003859C13AF4004CbDbD210759EfAe9FF` |
| Loan token / collateral token (mocks) | Base Sepolia | `0x3da65E30d8D04230773Bc66A0275578d7b047EC7` / `0x88F7409Ce3109736200fE30B910eB0a89Beb8c19` |
| Morpho Blue (existing deployment) | Base Sepolia | `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb` |

Market id `0x0f8389cb63ee366355cb9a70dbb842d628ce0d431456bee3ae5a394e1769eafd`, LLTV 77%. All addresses are also in
[`deployments/`](deployments/).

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
(see the failure paths below); loops 13 to 22 ran on the v3 contract.

## Failure paths

| Failure | Behaviour | Test | Live transaction |
|---|---|---|---|
| Event storm | At most 10 borrowers per callback; the rest follow. Live: 11 underwater borrowers, all liquidated in 2 callbacks | `test_eventStormStaysBoundedAndEveryBorrowerIsCovered` | `0xfd205850571898a5cff5935f64740a57457ee2f3ffa6d04356e5388f4fca8361`, `0x7b7027739fd7d8208dc766bd2edb6f7dd866aee59b58eb626a0675b0cfa78f20` |
| Swap venue unavailable | Router unset: Morpho pulls the repayment from the reserve, fill logged as `Reserve` | `test_swapFailureFallsBackToReserve` | `0xc2f19b0e1de1830957d0874a248e12da79e377367c8508bc5e9ce038361f5e54` |
| Stale oracle | `setMaxPriceAge`: a scan on an older price emits `StalePrice` and requests nothing | `test_stalePriceSkipsTheScanLogsItAndResumesOnAFreshPrice` | `0x55891bceb23ca41cca3d11a65eb0e709c20fecc3da8f29f1581f0a6b12f2938b` |

The live storm also showed two redundant callbacks: the 10-block cooldown is shorter than the round trip, so
already-liquidated borrowers were requested again. `Backstop` re-checked Morpho and skipped them, so they cost gas and
REACT but did no harm. Details and limits: [`P5.md`](P5.md).

## Known limits

- The bonus goes to one configured address, not to all lenders. Morpho has no pro-rata donation function.
- The reactive contract pays REACT per reaction and goes silent when it runs dry (it did, at loop 23). Cost per loop was
  about 0.05 REACT while the mirror held 9 borrowers and about 0.2 REACT with 20, because each reaction scans every
  mirrored borrower (the second figure is estimated from the balance drop over 9 loops, not from per-transaction
  receipts). A dry contract then needs `coverDebt()` and a resync. Sizing: [`docs/float-sizing.md`](docs/float-sizing.md). Check before use:
  `node --env-file=.env script/preflight.ts`.
- One market per reactive contract. A market with earlier positions needs a one-time `seed`.
- The oracle is a demo push oracle. A Chainlink market would subscribe to the feed's `AnswerUpdated` event.
- Not audited. The mirror can be wrong; that only wastes a callback, because the destination re-checks every position.
- A design for a 2 s first look on the liquidation (not built): [`docs/grace-window.md`](docs/grace-window.md).

## Repository layout

- `src/Backstop.sol`: destination liquidator (callback proxy only, re-checks health on Morpho).
- `src/BackstopReactive.sol`: reactive contract on Lasna (mirror, batching, cooldown, stale-price check).
- `src/lib/HealthMath.sol`: Morpho's health and liquidation arithmetic, used by both contracts.
- `src/DemoOracle.sol`, `src/mocks/MockERC20.sol`: demo market inputs on testnet.
- `test/`: 27 fork tests against the real Morpho Blue and Uniswap v3 on Base Sepolia.
- `script/`: deployment, seeding, the loop runner, latency and polling-baseline harness, `preflight.ts`.
- `deployments/`: deployed addresses. `data/`: loop records. `docs/`: sizing and design notes.
- `app/`: Next.js dashboard that reads the live market and the recorded loops.

## Run it

```shell
forge build && forge test                       # 27 tests, forks Base Sepolia
cd app && npm install && npm run dev            # dashboard on http://localhost:3000
cp .env.example .env                            # DEPLOYER_PRIVATE_KEY (testnet only) to deploy or run loops
```

Deploy: `forge script script/DeployBase.s.sol --rpc-url base_sepolia --broadcast`, then
`forge script script/DeployLasna.s.sol --rpc-url lasna --broadcast`, then `Backstop.setReactiveSender(<reactive address>)`.

## License

MIT, see [`LICENSE`](LICENSE).
