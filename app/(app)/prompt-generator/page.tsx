import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { Suspense } from "react"
import PromptGeneratorForm from "@/components/prompt-generator-form"

export default async function PromptGeneratorPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-4xl mx-auto">
        {/* The form component owns the title row so the Standard/Bespoke
            toggle can sit directly across from the H1 (it needs client
            state, and the page is a server component). */}
        <Suspense fallback={<div className="text-white/40">Loading...</div>}>
          <PromptGeneratorForm userId={user.id} />
        </Suspense>
      </div>
    </div>
  )
}
