import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Plus, Play, Sparkles } from "lucide-react"
import { CopyDemoLinkButton } from "@/components/copy-demo-link-button"

// Minimal listing page so the bespoke save flow has a destination and the
// operator can spot bespoke Androids at a glance via the BESPOKE badge.
// Standard Androids show alongside bespoke ones; the only differentiator
// is the badge next to the name.
export default async function MyAndroidsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  const { data: androids } = await supabase
    .from("androids")
    .select("id, name, company_name, niche, is_bespoke, public_demo_token, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-5xl mx-auto">
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-2">My Androids</h1>
            <p className="text-muted-foreground text-lg">Every Android you have generated, standard and bespoke.</p>
          </div>
          <Button asChild className="bg-aether text-white hover:aether-glow shrink-0">
            <Link href="/prompt-generator">
              <Plus className="h-4 w-4 mr-2" />
              New Android
            </Link>
          </Button>
        </div>

        {!androids || androids.length === 0 ? (
          <div className="text-center py-16 rounded-xl glass glass-border">
            <div className="w-16 h-16 rounded-full bg-aether/10 flex items-center justify-center mx-auto mb-4">
              <Sparkles className="h-8 w-8 text-aether" />
            </div>
            <p className="text-white/60 mb-4">No androids yet. Create your first one.</p>
            <Button asChild className="bg-aether text-white hover:aether-glow">
              <Link href="/prompt-generator">Get Started</Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-3">
            {androids.map((android) => (
              <li
                key={android.id}
                className="flex items-center justify-between gap-4 p-4 rounded-xl glass glass-border hover:shadow-[0_0_30px_rgba(8,159,239,0.15)] transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <h3 className="text-lg font-semibold text-white truncate">{android.name}</h3>
                  {android.is_bespoke && (
                    <span className="bg-[#00AAFF]/15 text-[#00AAFF] text-xs font-bold px-2 py-0.5 rounded-full shrink-0">
                      BESPOKE
                    </span>
                  )}
                  {android.company_name && (
                    <span className="text-sm text-white/50 truncate">· {android.company_name}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {android.is_bespoke && android.public_demo_token && (
                    <CopyDemoLinkButton token={android.public_demo_token} />
                  )}
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="border-aether text-aether hover:bg-aether hover:text-white bg-transparent"
                  >
                    <Link href={`/demo/${android.id}`}>
                      <Play className="h-4 w-4 mr-2" />
                      Open Demo
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
