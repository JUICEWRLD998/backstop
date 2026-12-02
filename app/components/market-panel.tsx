"use client"

import { useEffect, useState } from "react"
import NumberFlow from "@number-flow/react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { readSnapshot, type MarketSnapshot } from "@/lib/chain"

const POLL_MS = 4000

function Stat({ label, value, suffix, decimals = 2 }: { label: string; value: number; suffix?: string; decimals?: number }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">
          <NumberFlow value={value} suffix={suffix} format={{ maximumFractionDigits: decimals }} />
        </CardTitle>
      </CardHeader>
    </Card>
  )
}

export function MarketPanel() {
  const [snap, setSnap] = useState<MarketSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const s = await readSnapshot()
        if (alive) {
          setSnap(s)
          setError(null)
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "read failed")
      }
    }
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  if (!snap) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
        {error && <p className="col-span-full text-sm text-destructive">RPC error: {error}</p>}
      </div>
    )
  }

  const liquidatable = snap.health !== null && snap.health < 1
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total supplied (bLOAN)" value={snap.totalSupply} />
        <Stat label="Total borrowed (bLOAN)" value={snap.totalBorrow} />
        <Stat label="Utilization" value={snap.utilization} suffix="%" />
        <Stat label="Oracle price (bLOAN per bCOLL)" value={snap.price} />
      </div>
      <Card>
        <CardHeader>
          <CardDescription>Watched borrower</CardDescription>
          <CardTitle className="flex items-center gap-3">
            <span className="tabular-nums">
              {snap.debt === 0 ? "No debt" : `Health ${snap.health?.toFixed(3)}`}
            </span>
            <Badge variant={liquidatable ? "destructive" : "secondary"}>
              {snap.debt === 0 ? "closed" : liquidatable ? "liquidatable" : "healthy"}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
          <span>Collateral: {snap.collateral.toFixed(4)} bCOLL</span>
          <span>Debt: {snap.debt.toFixed(2)} bLOAN</span>
          <span>Base Sepolia block {snap.block.toString()}</span>
        </CardContent>
      </Card>
    </div>
  )
}
