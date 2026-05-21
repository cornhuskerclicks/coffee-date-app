"use client"

import { useState } from "react"
import { Link2, Check } from "lucide-react"

/**
 * Copy-public-demo-link button for the My Androids list. Lives in a
 * client component because the operator's clipboard is only reachable
 * from the browser. The parent page (server component) passes the raw
 * token; we resolve the absolute URL at click time so this works in any
 * environment without leaking origin into server output.
 */
export function CopyDemoLinkButton({ token }: { token: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    const url = `${window.location.origin}/demo/public/${token}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch (err) {
      console.log("[v0] Clipboard write failed:", (err as Error).message)
      // Fallback: prompt the operator with the URL so they can copy manually.
      window.prompt("Copy this demo link:", url)
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-[#00AAFF]/30 text-[#00AAFF] hover:bg-[#00AAFF]/10 transition-colors shrink-0"
      aria-label={copied ? "Demo link copied" : "Copy public demo link"}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy demo link"}
    </button>
  )
}
