export interface Profile {
  id: string
  email: string
  full_name: string | null
  created_at: string
  updated_at: string
}

export interface Android {
  id: string
  user_id: string
  name: string
  prompt: string
  // Top-level company name (mirrors the androids.company_name column).
  // Bespoke Androids rely on this for the demo header since their
  // business_context is null.
  company_name?: string | null
  is_bespoke?: boolean | null
  // Bespoke Androids may set an explicit opening_message that the demo
  // renders verbatim as the first chat bubble. Standard Androids leave
  // this null and rely on extractFirstMessage in components/demo-chat.tsx.
  opening_message?: string | null
  // Public demo link: bespoke androids get a token at insert time. The
  // token alone is not enough — public_demo_enabled must also be true,
  // enforced by the androids_public_demo_read RLS policy.
  public_demo_token?: string | null
  public_demo_enabled?: boolean | null
  business_context: BusinessContext | CoffeeDateContext | null
  created_at: string
  updated_at: string
}

export interface BusinessContext {
  businessName: string
  company_name?: string
  industry: string
  niche?: string
  targetAudience: string
  painPoints: string[]
  solution: string
  uniqueValue: string
  tone: string
}

export interface CoffeeDateContext {
  businessName: string
  company_name?: string
  androidName: string
  serviceType: string
  niche?: string
  shortService: string
  nicheQuestion: string
  valueProp: string
  calendarLink: string
  regionTone: string
  industryTraining: string
  website: string
  openingHours: string
  promiseLine: string
}

export interface Session {
  id: string
  user_id: string
  android_id: string
  title: string
  status: string
  created_at: string
  updated_at: string
}

export interface Message {
  id: string
  session_id: string
  role: "user" | "assistant"
  content: string
  created_at: string
}
