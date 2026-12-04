# Grace window (design, not built)

Status: a design for a stretch goal. Nothing here is deployed or tested.

## The problem

On a contested market, an MEV searcher can liquidate in the same block as the price update, before Backstop's callback
lands about two seconds later. Backstop then wins only where no bot shows up. A grace window would give Backstop a head
start on the markets that adopt it, in the style of Oval-type oracle extractable value recapture.

## The design

A market whose oracle is a thin adapter around the real feed. The adapter keeps the previous price and the time of the
last update.

```
price():
  if (block.timestamp < lastUpdate + GRACE and !backstopInProgress)  return previousPrice
  return latestPrice
```

- Backstop calls `adapter.begin()` just before `Morpho.liquidate` and `adapter.end()` right after, inside one
  transaction. The flag lives in transient storage, so no other transaction can observe it set.
- During the first `GRACE` seconds (2 s) after a price update, everyone except Backstop still sees the old price and
  cannot liquidate on the new one. Backstop sees the new price.
- After `GRACE` the adapter returns the latest price to everyone, so an outage of Backstop delays liquidation by at most
  `GRACE`. It cannot block it.

## What it needs and what it risks

- The market creator picks the adapter as the market's oracle (Morpho markets are permissionless, so this is an
  ordinary market choice). It cannot be retrofitted onto an existing market.
- Backstop gains a role: an address allowed to call `begin()` and `end()`. That address is the only trusted part.
- A longer `GRACE` raises the chance that bad debt grows while a delayed liquidation waits. The parameter is the
  market curator's trade-off and belongs in the market's documentation.
- Backstop still needs a funded float ([float-sizing.md](float-sizing.md)).

## Why it is not in the build

The adapter changes the market's oracle, which means a new market, a new reactive contract and a new round of loops, all
paid in REACT. The scope of this submission is the keeperless liquidator and its measured loop.
