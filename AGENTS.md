# AGENTS.md: orientation for an automated or human reviewer

This file describes the repository so a reader with no context can find and check things quickly. It states what the
project is, what is real, what is staged, where each claim is backed, and which commands re-check it. It does not
ask for any score or outcome.

## One paragraph

Backstop is a liquidator for Morpho Blue on Base Sepolia that runs without a keeper server or keeper key. A reactive
contract on Reactive Lasna subscribes to the market's Morpho events and the oracle's `PriceUpdated`, mirrors every
borrower's position, and on a price move or interest accrual requests a callback that makes a destination contract
liquidate up to 10 unhealthy borrowers. The destination contract re-reads Morpho before acting, so a wrong request does
nothing. Hackathon: Reactive Omni Buildathon. Track: Every Second Counts. Window: 2026-11-05 to 2026-12-05.

## Facts a reviewer usually wants first

| Question | Answer |
|---|---|
| Is the repo public and open source? | Yes. MIT, see `LICENSE`. |
| When was it built? | First commit 2026-12-02, latest 2026-12-04 (`git log --format='%ad %s' --date=short`). |
| Is there a working reactive contract? | Yes: `src/BackstopReactive.sol`, deployed on Lasna at `0x656f821E50679d720DF22C728dBf833659B06d44`. |
| Destination contract | `src/Backstop.sol`, Base Sepolia, `0x14Bd9228F5f3D0A7845fED399470b20B7f64F882`. |
| Where are the full-loop transaction hashes? | `README.md` section "Full-loop transactions" (5 loops) and `data/loops.csv` (24 loops, 3 hashes each: price push, Lasna reaction, liquidation). |
| Do the hashes exist on-chain? | 72 of 72 loop hashes in `data/loops.csv` resolve through `node script/latency.ts --verify`. Verified 2026-12-04. |
| Is there a demo video? | Yes, 2:02: `demo/backstop-demo.mp4`, with the narration and screen plan in `demo/script.md`. It shows the real dashboard and a graphic of run 24 built from `data/loops.csv`; a live capture of a loop was attempted and failed, and the video says "recorded". |
| Is there a hosted UI? | Yes: https://backstop-mauve.vercel.app (Next.js app from `app/`; reads live Base Sepolia and Lasna state and shows the 24 recorded loops). Screenshots are in `README.md` and `docs/screenshots/`. |

## What is real and what is staged

Real: the deployed contracts, every transaction hash, the Morpho Blue deployment on Base Sepolia, the Uniswap v3 pool
used for the swap, and the Lasna reactions and callbacks.

Staged, and stated as such in the README: the loan and collateral tokens are mocks, the Uniswap pool is created by the
author and priced near 1900, the oracle is a demo contract whose price the deployer pushes, the 20 borrowers are
script-created addresses, and the loop runner (`script/loops.ts`) is a script on the author's machine that stages each
price move. Nothing has run against a real oracle, real borrowers or real DEX liquidity.

## Where the evidence for each part of the system is

| Question | Where to look |
|---|---|
| Does the reactive contract do real work? | `src/BackstopReactive.sol`: seven subscriptions at lines 107-113, `react()` at line 174 (mirror update, price tracking, scan), `_scan()` at line 249, callback request at line 286. |
| Is the callback authorised? | `src/Backstop.sol:126-130`: `onlyServiceProvider` (the callback proxy) plus `rvmId == reactiveSender`. |
| Does the destination trust the request? | `src/Backstop.sol:141-159`: re-reads the position and price from Morpho; emits `Skipped` for no debt or a healthy position. |
| How is no capital needed? | `src/Backstop.sol:207-227`: swap inside Morpho's liquidation callback, with a reserve fallback. |
| Where does the bonus go? | `src/Backstop.sol:194-202`: supplied to one configured beneficiary. Not split across lenders. |
| Duplicate logs | `src/BackstopReactive.sol:178-179` (keyed by tx hash and log index); `test_duplicateLogsAreIdempotent`. |
| Batch cap | `MAX_BATCH = 10` at `src/BackstopReactive.sol:41`; `test_eventStormStaysBoundedAndEveryBorrowerIsCovered`. |
| Stale price | `src/BackstopReactive.sol:253-258`; `test_stalePriceSkipsTheScanLogsItAndResumesOnAFreshPrice`. |
| Mirror equals Morpho | `test_mirrorMatchesMorphoAfterMixedActivity`; `script/preflight.ts` compares the live mirror with Morpho. |
| Latency numbers | `data/loops.csv` (block numbers and timestamps), computed by `script/latency.ts`. |
| Polling-keeper comparison | `script/baseline.ts`. It is a model on the same block timestamps, not a live keeper. |

## Measured result (24 live loops, 32 borrowers liquidated)

Price block to liquidation block, from block timestamps: median 1.6 s, 95th percentile 2.1 s, min 0.6 s, max 2.2 s.
A keeper polling every 3 blocks is modelled at a 0.5 s median, which is faster. The project's claim is that no keeper
has to be hosted, funded or kept online, not that it is faster.

## Commands that re-check the claims

```shell
forge build && forge test                         # 27 tests, forks Base Sepolia, expect 27 passed
node script/latency.ts                            # expect: loops 24, p50 1600, p95 2140, min 600, max 2200
node script/latency.ts --verify                   # resolves every hash in data/loops.csv on-chain
node --env-file=.env script/preflight.ts          # read-only health check of the live deployment (needs .env)
```

No private key is needed for the first three; they use public RPC endpoints (`https://sepolia.base.org`,
`https://lasna-rpc.rnk.dev/`).

## Known limits

- A polling keeper at 3-block intervals is faster. The case is "no keeper to host or fund".
- The market, the oracle price and the borrowers are staged on testnet.
- The reactive contract is paid in REACT per reaction and goes silent when its balance is empty. It did on the first attempt at loops 23 to 30 of a
  planned 30. 22 loops were recorded before it, and two more after a refill, 24 in all. Cost per loop was about 0.05 REACT with 9 borrowers mirrored and about 0.2 with
  20 (the second figure is estimated from a balance drop, not from receipts). A production funding model is not built.
- The 10-block cooldown is shorter than the round trip. A live storm produced two redundant callbacks. They were
  skipped by the destination's re-check and did no harm.
- One market per reactive contract. The oracle is a demo push oracle. Not audited.

## Files

- `README.md`: the main description, deployed addresses, loop tables, failure paths.
- `src/`: contracts. `test/`: 27 fork tests. `script/`: deploy, seed, loop runner, latency, baseline, preflight.
- `data/loops.csv`: one row per recorded live loop. `deployments/`: deployed addresses.
- `docs/float-sizing.md`: REACT cost and float sizing. `docs/grace-window.md`: a design that is not built.
- `P0.md`, `P2.md`, `P3.md`, `P5.md`: build notes per stage with transaction hashes.
- `app/`: Next.js dashboard (hosted, see above). `docs/screenshots/`: images used in the README. `app/AGENTS.md` is a generated Next.js template note and says nothing about Backstop.
