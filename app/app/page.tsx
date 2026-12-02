import { MarketPanel } from "@/components/market-panel"
import { BASE_SEPOLIA, LASNA, P0_TXS } from "@/lib/deployments"

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`

const proof = [
  { step: "1. Price push 2000 to 1900", chain: "Base Sepolia", hash: P0_TXS.price, base: BASE_SEPOLIA.explorer },
  { step: "2. Reactive transaction", chain: "Lasna", hash: P0_TXS.reactive, base: LASNA.explorer },
  { step: "3. Callback and liquidation", chain: "Base Sepolia", hash: P0_TXS.liquidation, base: BASE_SEPOLIA.explorer },
]

export default function Page() {
  return (
    <main className="mx-auto flex min-h-svh max-w-5xl flex-col gap-8 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Backstop</h1>
        <p className="max-w-2xl text-muted-foreground">
          Morpho Blue markets that liquidate their own underwater loans about a second after the price moves. Live
          state from Base Sepolia.
        </p>
      </header>
      <MarketPanel />
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">First full loop (P0)</h2>
        <ul className="divide-y rounded-lg border text-sm">
          {proof.map((p) => (
            <li key={p.hash} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>
                {p.step} <span className="text-muted-foreground">on {p.chain}</span>
              </span>
              <a className="font-mono text-xs underline underline-offset-4" href={`${p.base}/tx/${p.hash}`}>
                {short(p.hash)}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
