import { createClient } from "@supabase/supabase-js"
import { notFound } from "next/navigation"
import DemoChat from "@/components/demo-chat"

/**
 * Public bespoke demo page.
 *
 * Lives outside the (app) group, so the auth-gated layout never wraps it.
 * Middleware also skips /demo/public/* (see middleware.ts) so unauthenticated
 * visitors hit this route directly.
 *
 * Authorization is the token + the androids_public_demo_read RLS policy:
 * the anon key can only see rows where public_demo_token IS NOT NULL,
 * public_demo_enabled = true, and is_bespoke = true. We use a bare anon
 * client (no cookies, no SSR helper) so the read goes through the anon
 * role unambiguously.
 */
export default async function PublicDemoPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) {
    console.log("[v0] Public demo page: Supabase env not configured")
    notFound()
  }

  const supabase = createClient(supabaseUrl, anonKey)

  const { data: android, error } = await supabase
    .from("androids")
    .select("*")
    .eq("public_demo_token", token)
    .eq("public_demo_enabled", true)
    .eq("is_bespoke", true)
    .maybeSingle()

  if (error || !android) {
    console.log("[v0] Public demo page: token not found or RLS blocked", error?.message)
    notFound()
  }

  return <DemoChat android={android} userId={null} publicToken={token} autoPresent={true} />
}
