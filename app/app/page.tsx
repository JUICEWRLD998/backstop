import { LiveBoard } from "@/components/live-board"
import { loopsData } from "@/lib/data"

export default function Page() {
  return (
    <main
      id="main"
      className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pt-8 sm:px-6"
    >
      <header className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">
          Morpho Blue · Base Sepolia · LLTV 77%
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">
          bCOLL / bLOAN market
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Underwater loans in this market liquidate themselves about two seconds
          after the price moves. The bonus is supplied to one configured
          address, not split across lenders.
        </p>
      </header>
      <LiveBoard
        bonus={loopsData.summary.bonus}
        loopCount={loopsData.summary.loops}
      />
    </main>
  )
}
