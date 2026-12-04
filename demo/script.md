# Backstop demo script

Voice: Gemini Despina (house narrator). Total about 2:02. Every number is from data/loops.csv (24 loops) or the README.
The live capture of a loop was attempted and failed (recorder fell behind while the loop ran), so the footage is the real dashboard plus a graphic of run 24 built from its recorded chain data. It is labelled as recorded.

| Start | Narration | On screen |
|---|---|---|
| 0.4 s | Every lending market needs someone watching for loans that go bad. Today, that someone is a bot on a server. | Borrower card: health bar drops from 1.45 to underwater; keeper-bot card (1 server, 1 private key, 0 downtime). |
| 8.2 s | That bot needs a machine that never sleeps, and a private key that can move funds. If it goes down, the market is left holding bad debt. | Three cost cards: machine that never sleeps, key that can move funds, bad debt. |
| 16.6 s | Backstop replaces the bot with two smart contracts. No server. No key. Nobody who has to stay awake. | Backstop wordmark, tagline, chips: no server, no key, nobody awake. |
| 24.6 s | This is the live dashboard. It's a test market on Morpho Blue, with twenty borrowers. Each bar is a loan's health. Below one, the loan can be liquidated. | Real screen recording of the live dashboard (backstop-mauve.vercel.app), overview page, callouts. |
| 34.6 s | And this is every run we recorded. Twenty-four times, we pushed the price down on Base Sepolia. Each row links the three transactions: the price push, the reaction on the Reactive network, and the liquidation. | Real screen recording of the Loops page, scrolling the loop log, callouts. |
| 49.3 s | Take run twenty-four. The price drops two percent. Two point two seconds later, the borrower is liquidated. No person, and no server of ours, in between. | Run 24 graphic from data/loops.csv: price push, Lasna reaction, liquidation, counter 0.0 to 2.2 s. |
| 59.7 s | Here's how it works. A reactive contract on Lasna watches the Morpho market and the price oracle. When the price moves, it works out who is now underwater, and sends a callback to a contract on Base. | Diagram: Morpho Blue, BackstopReactive on Lasna, Backstop; arrows for events and callback. |
| 72.7 s | That contract checks every loan on Morpho again before it acts, so a false alarm does nothing. Then it sells the seized collateral on Uniswap inside the same transaction, so it needs no capital. | Three steps: re-check on Morpho, liquidate, sell on Uniswap; no capital needed. |
| 86.0 s | Across twenty-four live runs, the median time from price move to liquidation is one point six seconds. We checked all seventy-two transaction hashes on chain. | Tiles: 24 runs, 1.6 s median, 2.1 s p95, 72 of 72 hashes; bar per run from loops.csv. |
| 97.0 s | To be straight with you: a bot polling every few blocks would be faster. The point of Backstop is that it removes the bot. And the market is a test setup, with mock tokens and a demo oracle. The mechanism is real, and you can verify it yourself. | Polling bot 0.5 s modelled vs Backstop 1.6 s measured; staged vs real cards. |
| 112.4 s | This is Backstop. Liquidations with no keeper. The code and the live dashboard are linked below. | Wordmark, tagline, dashboard and repo URLs, byline. |

Takes: l09 was generated with gemini-3.8-flash-lite-tts after the daily quota of gemini-3.8-flash-tts ran out; l10 and l11 were re-taken once (first take read "But backstop removes is the bot" and a garbled name, caught by an independent transcription).
