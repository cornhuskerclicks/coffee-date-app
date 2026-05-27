import { streamText, convertToModelMessages } from "ai"
import { createAnthropic } from "@ai-sdk/anthropic"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    console.log("[v0] ===== Chat API POST Request =====")
    console.log("[v0] Request URL:", request.url)

    const body = await request.json()
    const { messages } = body
    console.log("[v0] Messages count:", messages?.length || 0)

    // Get androidId from URL search params
    const url = new URL(request.url)
    const androidId = url.searchParams.get("androidId")
    console.log("[v0] Android ID from params:", androidId)

    if (!androidId) {
      console.error("[v0] ERROR: Missing Android ID")
      return Response.json({ error: "Android ID is required" }, { status: 400 })
    }

    // Verify ANTHROPIC_API_KEY is configured
    if (!process.env.ANTHROPIC_API_KEY) {
      console.error("[v0] ERROR: ANTHROPIC_API_KEY not configured")
      return Response.json({ error: "AI service not configured" }, { status: 500 })
    }

    const supabase = await createClient()
    console.log("[v0] Supabase client created")

    // Get the android's prompt
    const { data: android, error: androidError } = await supabase
      .from("androids")
      .select("*")
      .eq("id", androidId)
      .single()

    if (androidError || !android) {
      console.error("[v0] ERROR: Android not found:", androidError)
      return Response.json({ error: "Android not found" }, { status: 404 })
    }

    console.log("[v0] Found android:", android.name)
    console.log("[v0] Prompt exists:", !!android.prompt)
    console.log("[v0] Prompt length:", android.prompt?.length || 0)

    // Use Anthropic provider directly with the API key (consistent with other
    // routes in the app) instead of Vercel AI Gateway
    console.log("[v0] Creating streamText with claude-sonnet-4-5-20250929 via ANTHROPIC_API_KEY")

    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    })

    const result = streamText({
      model: anthropic("claude-sonnet-4-5-20250929"),
      system: android.prompt,
      messages: await convertToModelMessages(messages),
    })

    console.log("[v0] Streaming response created, returning toUIMessageStreamResponse()")

    return result.toUIMessageStreamResponse()
  } catch (error) {
    console.error("[v0] FATAL ERROR in Chat API:", error)
    console.error("[v0] Error stack:", error instanceof Error ? error.stack : "No stack trace")
    return Response.json(
      {
        error: "Failed to generate response",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
