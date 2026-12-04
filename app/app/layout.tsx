import type { Metadata, Viewport } from "next"
import Link from "next/link"
import { Geist, Geist_Mono } from "next/font/google"

import "./globals.css"
import { Nav } from "@/components/nav"
import { BASE_SEPOLIA, LASNA } from "@/lib/deployments"
import { cn } from "@/lib/utils"

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" })
const fontMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" })

export const metadata: Metadata = {
  title: "Backstop: Morpho markets that liquidate themselves",
  description:
    "A reactive liquidator for Morpho Blue. Underwater loans are liquidated about two seconds after the price moves, with no server and no key. The bonus is supplied to one configured address.",
}

export const viewport: Viewport = {
  themeColor: "#f9fafb",
  colorScheme: "light",
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={cn("font-sans", fontMono.variable, geist.variable)}
    >
      <body className="min-h-svh">
        <a
          href="#main"
          className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-30"
        >
          Skip to content
        </a>
        <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex items-center gap-6">
              <Link
                href="/"
                className="flex items-center gap-2 text-[15px] font-semibold tracking-tight"
              >
                <span
                  aria-hidden
                  className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground"
                >
                  <svg
                    viewBox="0 0 16 16"
                    className="size-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      d="M3 13V6l5-3 5 3v7M6 13V9h4v4"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span translate="no">Backstop</span>
              </Link>
              <Nav />
            </div>
            <p className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-success"
                />
                Base Sepolia
              </span>
              <span aria-hidden>·</span>
              <span>Reactive Lasna</span>
            </p>
          </div>
        </header>
        {children}
        <footer className="mt-16 border-t text-xs text-muted-foreground">
          <p className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-6 sm:px-6">
            <span>
              Testnet only. Tokens are mocks (bCOLL, bLOAN); positions are
              seeded.
            </span>
            <span className="flex gap-4">
              <a
                className="-my-1 py-1 underline-offset-4 hover:underline"
                href={`${BASE_SEPOLIA.explorer}/address/${BASE_SEPOLIA.backstop}`}
              >
                Backstop contract
              </a>
              <a
                className="-my-1 py-1 underline-offset-4 hover:underline"
                href={`${LASNA.explorer}/address/${LASNA.backstopReactive}`}
              >
                Reactive contract
              </a>
            </span>
          </p>
        </footer>
      </body>
    </html>
  )
}
