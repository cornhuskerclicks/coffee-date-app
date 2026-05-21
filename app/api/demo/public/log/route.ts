import { createClient as createSupabaseJs } from "@supabase/supabase-js"
import { NextResponse } from "next/server"

/**
 * Public Coffee Date demo log writer.
 *
 * Anonymous prospects cannot satisfy the demo_logs RLS user_id check, so
 * this route validates the token via anon-readable RLS on `androids`,
 * then uses the service role to insert a demo_log attributed to the
 * android's owner with via_public_link = true.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json()
    const { token, sessionId, messages, completedAt } = body

    if (!token || typeof token !== "string") {
      return NextResponse.json({ error: "Missing demo token" }, { status: 400 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return NextResponse.json({ error: "Supabase not configured" }, { status: 500 })
    }

    // Validate via anon-readable RLS — only bespoke + enabled + token-bearing
    // rows are visible to the anon role.
    const anon = createSupabaseJs(supabaseUrl, anonKey)
    const { data: android, error: lookupError } = await anon
      .from("androids")
      .select("id, user_id, public_demo_enabled, is_bespoke")
      .eq("public_demo_token", token)
      .maybeSingle()

    if (lookupError || !android) {
      return NextResponse.json({ error: "Demo not found" }, { status: 404 })
    }

    if (!android.is_bespoke || !android.public_demo_enabled) {
      return NextResponse.json({ error: "Demo not available" }, { status: 403 })
    }

    // Service-role insert: the operator owns the row, not the anonymous
    // visitor. Type is always "test" for public-link runs.
    const admin = createSupabaseJs(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: demoLog, error: insertError } = await admin
      .from("demo_logs")
      .insert({
        user_id: android.user_id,
        android_id: android.id,
        type: "test",
        niche_id: null,
        niche_name: null,
        session_id: sessionId || null,
        via_public_link: true,
        messages: Array.isArray(messages) ? messages : null,
        completed_at: completedAt || new Date().toISOString(),
      })
      .select()
      .single()

    if (insertError) {
      console.log("[v0] Public demo log insert failed:", insertError.message)
      return NextResponse.json({ error: "Failed to log demo" }, { status: 500 })
    }

    return NextResponse.json({ success: true, demoLog })
  } catch (error) {
    console.log("[v0] Public demo log error:", (error as Error).message)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
