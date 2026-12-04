# Backstop

Morpho Blue markets that liquidate their own underwater loans about a second after the price moves, with no keeper
server and no keeper key. Built for the Reactive Omni Buildathon, track Every Second Counts.

Author: Mustapha Fadhlullah, independent security researcher.

## What it does

A reactive contract on Reactive Lasna watches a Morpho Blue market on Base Sepolia. When the oracle price changes,
it asks the `Backstop` contract on Base Sepolia, through the Reactive callback, to liquidate each watched borrower.
`Backstop` does not trust the request: it re-reads the position and the oracle from Morpho and liquidates only when
Morpho itself would call the loan unhealthy. A stale or duplicated callback is a harmless no-op.

```
Base Sepolia                                   Reactive Lasna
 DemoOracle.setPrice() ── PriceUpdated log ──▶ BackstopReactive.react()
                                                  │ requestCallbackV_1_0
 Backstop.liquidateIfUnhealthy() ◀── callback proxy ┘
   └─ re-check health on Morpho ─▶ Morpho.liquidate()
```

## Proof of the loop (P0, 2026-12-02)

| Step | Chain | Transaction |
|---|---|---|
| Price push 2000 to 1900 | Base Sepolia | `0xe9d0da137870954854d636356e5ad844c25b8cd3f12b0b21d93671edca50c6c5` |
| Reactive transaction | Lasna | `0x432e514ebb94fa516b13757a62c6c8cec12c90dd76e8d5a0b5a150550060c871` |
| Callback and liquidation | Base Sepolia | `0x0f242182d83a4be9440b06766e43ebfb4b7dbed3c73fd5fa5073ef86f8c3cfd4` |

The borrower's debt went from 1500 to 0 and the seized collateral matches Morpho's incentive formula. The price
transaction and the liquidation are 1.4 s apart (block timestamps). Details and addresses: [`P0.md`](P0.md).

## Proof of the full mechanism (P2, 2026-12-02)

The reactive contract learned three borrowers from Morpho events alone (its mirror matched Morpho exactly, including
accrued interest). A price push then produced one callback that liquidated two borrowers in swap mode with zero
capital and supplied the bonus to the configured beneficiary address (0.8 s between the price block and the callback block).

| Step | Chain | Transaction |
|---|---|---|
| Price push 2000 to 1900 | Base Sepolia | `0xe46f78174dd11b38725f132c39dae47c8619658bc10594f64b015fe2c83c1761` |
| Reaction, 2 borrowers requested | Lasna | `0xdc0efcd0305b6887873f8eb5412f785b3f1647ce0c5eaef5502d146fcd33623a` |
| One callback, two liquidations | Base Sepolia | `0x54ed829693ddd7e6b6ca98239878de6688c11667675833c58ea7fb89e4a70c57` |

Details, addresses and limits: [`P2.md`](P2.md). `forge test` runs 27 tests on a Base Sepolia fork.

## Repository layout

- `src/Backstop.sol`: destination liquidator (callback proxy only, re-checks health on Morpho).
- `src/BackstopReactive.sol`: reactive contract on Lasna (subscribes to the oracle, requests callbacks).
- `src/DemoOracle.sol`, `src/mocks/MockERC20.sol`: demo market inputs on testnet.
- `script/DeployBase.s.sol`, `script/DeployLasna.s.sol`: deployment.
- `test/Backstop.fork.t.sol`: runs `Backstop` against the real Morpho on a Base Sepolia fork.
- `deployments/*.json`: deployed addresses, read by the scripts and the dashboard.
- `app/`: Next.js dashboard.

## Run it

```shell
forge build
forge test                 # forks Base Sepolia
cp .env.example .env       # set DEPLOYER_PRIVATE_KEY (testnet only)
forge script script/DeployBase.s.sol --rpc-url base_sepolia --broadcast
forge script script/DeployLasna.s.sol --rpc-url lasna --broadcast
```

## Failure paths (P5)

| Failure | Behaviour | Test | Live transaction |
|---|---|---|---|
| Event storm | At most 10 borrowers per callback; the rest follow. Live: 11 underwater borrowers, all liquidated in 2 callbacks | `test_eventStormStaysBoundedAndEveryBorrowerIsCovered` | `0xfd205850571898a5cff5935f64740a57457ee2f3ffa6d04356e5388f4fca8361`, `0x7b7027739fd7d8208dc766bd2edb6f7dd866aee59b58eb626a0675b0cfa78f20` |
| Swap venue unavailable | Router unset: Morpho pulls the repayment from the reserve, fill logged as `Reserve` | `test_swapFailureFallsBackToReserve` | `0xc2f19b0e1de1830957d0874a248e12da79e377367c8508bc5e9ce038361f5e54` |
| Stale oracle | `setMaxPriceAge`: a scan on an older price emits `StalePrice` and requests nothing | `test_stalePriceSkipsTheScanLogsItAndResumesOnAFreshPrice` | `0x55891bceb23ca41cca3d11a65eb0e709c20fecc3da8f29f1581f0a6b12f2938b` |

The live storm also showed two redundant callbacks (the cooldown is shorter than the round trip); they were harmless
skips. See [`P5.md`](P5.md).

Float sizing formula: [`docs/float-sizing.md`](docs/float-sizing.md). Pre-demo check: `node --env-file=.env script/preflight.ts`.
Design for a 2 s first look: [`docs/grace-window.md`](docs/grace-window.md). Details: [`P5.md`](P5.md).

## Status

P0 to P3 done: 12 live loops (median 1.5 s, 16 borrowers liquidated), limited by REACT, not the target of 30. P4 dashboard
built (`app/`, not deployed). P5 done: 27 passing tests and a live run for each failure path on the v3 reactive contract
(`0x656f821E50679d720DF22C728dBf833659B06d44`). The market is left in its storm end state and needs a reset before the demo.
