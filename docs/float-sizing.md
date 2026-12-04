# Sizing the REACT float

A reactive contract that runs out of REACT does not fail loudly. It accumulates a debt at the Reactive system contract
and then receives nothing: its mirror goes stale and a price move is not answered. This happened to Backstop twice
during the P3 loop runs (loop 5 timed out, and loop 12 timed out the first time because `coverDebt()` was skipped after
a top-up), and a third time on 2026-12-04, when loops 23 to 30 timed out after the float was sized at the old, lower
per-loop cost. The float is therefore an input to the design, not an afterthought.

## What a reaction costs

Every log the reactive contract subscribes to is one reaction, paid in REACT at the Lasna gas price.

| Input | Value | Source |
|---|---|---|
| Mirror update (one Borrow, Repay, SupplyCollateral, WithdrawCollateral, Liquidate or AccrueInterest log) | 0.011 to 0.024 REACT per reaction | measured in P3 |
| Reaction that scans 35 borrowers and requests a callback for 10 | **754,610 gas** | `forge test`, `test_eventStormStaysBoundedAndEveryBorrowerIsCovered` (a fork test: an estimate of Lasna gas, not a Lasna receipt) |
| Mean cost of one full loop (reset, reopen, shock, liquidation) | about 0.05 REACT with 9 borrowers mirrored (worst 0.13); **about 0.2 REACT with 20 mirrored** | P3 for the first; the second is estimated from the balance drop (1.9 REACT) over loops 14 to 22, after which the contract ran dry |

Converting gas to REACT assumes the P3 gas price. If 0.011 REACT is a 110,000 gas mirror update, the price is 100 gwei;
that conversion is inferred from the REACT figures, not read from a receipt.

## The formula

```
float  >=  margin x gasPrice x ( L x g_log  +  ceil(U / MAX_BATCH) x g_scan )

L          logs the contract reacts to in the window (Morpho events for the market, plus oracle updates)
g_log      gas of a mirror update          about 110,000 to 240,000
U          borrowers that go underwater in the window
MAX_BATCH  10, the cap in BackstopReactive (borrowers per callback)
g_scan     gas of a scanning reaction      754,610 measured at 35 borrowers scanned
margin     2
```

`g_scan` grows with the number of borrowers examined per scan (at most `MAX_SCAN` = 100). Linear extrapolation from the
one measurement gives about 21,000 gas per borrower scanned, so about 2.1 million gas at the cap. That extrapolation is
not measured.

## Worked example: 35 borrowers underwater at once

- Scanning reactions needed: `ceil(35 / 10)` = 4. The storm test confirms exactly 4 events, one callback each, none
  above 10 borrowers.
- Cost: 4 x 754,610 gas = 3.02 million gas, about 0.30 REACT at 100 gwei.
- With margin 2: about **0.6 REACT** to ride out the storm. The float after the P3 runs was about 0.005 REACT, so the
  contract would have gone silent in the first reaction.

## What protects the float

1. **Batch cap.** One event produces at most one callback of at most 10 borrowers, so a storm costs a bounded number of
   reactions. Tested.
2. **Cooldown.** A borrower that was just requested is not requested again for 10 origin blocks. Tested.
3. **Idempotent logs.** A duplicate log is applied once. Tested.
4. **Remainder rule.** Borrowers beyond the cap are requested on the next scanning event (an oracle update or an
   AccrueInterest log with interest above zero). Tested with oracle events; not exercised live.
5. **`script/preflight.ts`.** Run before any loop session or recording. It fails when the contract owes debt at the
   system contract, when the float is below `loops x 0.25` REACT (the planning figure for 20 mirrored borrowers), when the mirror differs from Morpho, or when Backstop
   is wired to a different reactive contract. It has a planted positive control (`--selftest`).

Rule for any top-up: send REACT, call `coverDebt()`, then `resync.ts`, then run preflight.

## The destination side

Callbacks are paid by the Backstop contract at the callback proxy on Base Sepolia, in the native token. The gas limit the
reactive contract requests is `400,000 + 450,000 x borrowers` (a full batch of 10 asks for 4.9 million gas, the
requested limit, not the gas used).
