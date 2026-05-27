import { createClient as createSupabaseJs } from "@supabase/supabase-js"
import { streamText, convertToModelMessages, type UIMessage } from "ai"
import { createAnthropic } from "@ai-sdk/anthropic"
import { NextResponse } from "next/server"

export const maxDuration = 30

/**
 * Public Coffee Date demo chat endpoint.
 *
 * Authorization is the bespoke android's `public_demo_token`. We validate
 * it server-side using the anon key (the `androids_public_demo_read` RLS
 * policy gates this to bespoke + token + enabled rows). No user session
 * is required — these links are meant to be shared with prospects.
 *
 * Uses the ANTHROPIC_API_KEY directly (same as other routes in the app)
 * rather than the Vercel AI Gateway, ensuring the demo works independently
 * of Vercel credit balance.
 */
export async function POST(req: Request) {
  try {
    const { messages, token }: { messages: UIMessage[]; token: string } = await req.json()

    if (!token || typeof token !== "string") {
      return NextResponse.json({ error: "Missing demo token" }, { status: 400 })
    }

    // Verify ANTHROPIC_API_KEY is configured
    if (!process.env.ANTHROPIC_API_KEY) {
      console.log("[v0] Public demo: ANTHROPIC_API_KEY not configured")
      return NextResponse.json({ error: "AI service not configured" }, { status: 500 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!supabaseUrl || !anonKey) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 })
    }

    const supabase = createSupabaseJs(supabaseUrl, anonKey)

    const { data: android, error: androidError } = await supabase
      .from("androids")
      .select("id, prompt, public_demo_enabled, is_bespoke")
      .eq("public_demo_token", token)
      .maybeSingle()

    if (androidError || !android) {
      console.log("[v0] Public demo: token lookup failed", androidError?.message)
      return NextResponse.json({ error: "Demo not found" }, { status: 404 })
    }

    if (!android.is_bespoke || !android.public_demo_enabled) {
      return NextResponse.json({ error: "Demo not available" }, { status: 403 })
    }

    console.log("[v0] Public demo chat: streaming with claude-sonnet-4-5-20250929 via ANTHROPIC_API_KEY")

    // Use Anthropic provider directly with the API key (consistent with other
    // routes in the app) instead of Vercel AI Gateway
    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    })

    const result = streamText({
      model: anthropic("claude-sonnet-4-5-20250929"),
      system: android.prompt,
      messages: await convertToModelMessages(messages),
    })

    return result.toUIMessageStreamResponse()
  } catch (error) {
    console.log("[v0] Public demo chat error:", (error as Error).message)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
