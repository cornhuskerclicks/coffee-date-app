"use client"

import { useRef, useEffect, useState } from "react"
import type React from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Send, RefreshCw, ArrowLeft, Link2, RotateCcw } from "lucide-react"
import { useRouter } from "next/navigation"
import type { Android } from "@/lib/types"
import { DemoLinkProspectModal } from "@/components/demo-link-prospect-modal"

interface DemoChatBaseProps {
  android: Android
  autoPresent?: boolean
}

// Discriminated union: an authenticated operator runs the demo with a
// userId (and may link a prospect), OR an anonymous visitor opens a
// shared public link with a publicToken (and gets a presentation-only
// experience). The two states are mutually exclusive.
type DemoChatProps =
  | (DemoChatBaseProps & { userId: string; publicToken?: never })
  | (DemoChatBaseProps & { userId: null; publicToken: string })

function stripCompletionMarker(text: string): string {
  // The bespoke prompt convention is to emit `[CONVERSATION_COMPLETE]`
  // as a sentinel for completion logging. The marker must never reach
  // the rendered chat bubble. Strip it (and any surrounding whitespace
  // it leaves behind) at render time only — the raw string is still
  // available for detection in onFinish.
  return text.replace(/\s*\[CONVERSATION_COMPLETE\]\s*/g, "").trimEnd()
}

function normalizeMessageText(message: any): string {
  if (!message) return ""
  if (typeof message.content === "string") return message.content
  if (Array.isArray(message.content))
    return message.content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("")
  if (Array.isArray(message.parts))
    return message.parts.map((p) => (typeof p === "string" ? p : p?.text || "")).join("")
  if (typeof message.text === "string") return message.text
  return ""
}

function TypingIndicator() {
  return (
    <div className="flex justify-start px-4 animate-fade-in-up">
      <div className="bg-[#E5E5EA] rounded-2xl px-4 py-3 shadow-lg">
        <div className="flex gap-1">
          <div className="w-2 h-2 rounded-full bg-zinc-500 animate-typing-dot" style={{ animationDelay: "0ms" }} />
          <div className="w-2 h-2 rounded-full bg-zinc-500 animate-typing-dot" style={{ animationDelay: "150ms" }} />
          <div className="w-2 h-2 rounded-full bg-zinc-500 animate-typing-dot" style={{ animationDelay: "300ms" }} />
        </div>
      </div>
    </div>
  )
}

function extractFirstMessage(
  prompt: string,
  androidName: string,
  companyName: string,
  prospectName: string,
  openingServicePhrase: string,
): string {
  const firstMessageMatch = prompt.match(/FIRST MESSAGE SENT:\s*\n(.*?)(?=\n\n|$)/s)
  if (firstMessageMatch && firstMessageMatch[1]) {
    return firstMessageMatch[1].trim()
  }

  // Fallback only fires for legacy Androids built before the FIRST MESSAGE
  // SENT block was added to the template. We still want a personalised
  // opener that uses the prospect's name and the explicit service phrase.
  return `It's ${androidName} from ${companyName} here. Is this the same ${prospectName} that reached out about ${openingServicePhrase} in the last couple of months?`
}

// iMessage between two iPhones: both sides use iOS system blue (#007AFF)
// with white text. Distinguished by tail/alignment, not colour. This is
// the look the user asked for ("iphone messaging to an iphone, so blue
// bubbles") — note real iMessage uses gray for the OTHER side, but the
// explicit request is both blue.
const aiBubble = {
  backgroundColor: "#007AFF",
  color: "#FFFFFF",
  borderRadius: 18,
  padding: "10px 14px",
  maxWidth: "75%",
  margin: "3px 0",
  whiteSpace: "pre-wrap" as const,
  lineHeight: 1.35,
  fontSize: "15px",
  fontWeight: 400,
  opacity: 1,
  mixBlendMode: "normal" as const,
  fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', sans-serif",
}

const userBubble = {
  backgroundColor: "#007AFF",
  color: "#FFFFFF",
  borderRadius: 18,
  padding: "10px 14px",
  maxWidth: "75%",
  margin: "3px 0",
  whiteSpace: "pre-wrap" as const,
  lineHeight: 1.35,
  fontSize: "15px",
  fontWeight: 400,
  opacity: 1,
  mixBlendMode: "normal" as const,
  fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
}

export default function DemoChat(props: DemoChatProps) {
  const { android, userId, autoPresent = false } = props
  // publicToken only exists on the public-link variant. When set, the
  // chat hits the unauthenticated /api/demo/public/chat route, the demo
  // log goes via /api/demo/public/log, and operator-only UI (Link
  // prospect, Back to /demo) is hidden.
  const publicToken = "publicToken" in props ? props.publicToken : undefined
  const isPublic = publicToken != null
  const router = useRouter()
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const [input, setInput] = useState("")
  const [isBooting, setIsBooting] = useState(true)
  const [showLogo, setShowLogo] = useState(true)
  const [showPhone, setShowPhone] = useState(false)
  const [showFirstMessage, setShowFirstMessage] = useState(false)
  const [showTypingForFirst, setShowTypingForFirst] = useState(false)
  const [isDarkMode, setIsDarkMode] = useState(false)
  const [presentationMode, setPresentationMode] = useState(autoPresent)
  // Demo owner can attribute this session to a specific prospect. Controlled
  // from the header's "Link prospect" button.
  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [linkedProspectId, setLinkedProspectId] = useState<string | null>(null)
  // Reset-demo confirmation dialog. Gating the reset behind a confirm step
  // prevents accidental clicks during a live demo from wiping the chat.
  const [resetDialogOpen, setResetDialogOpen] = useState(false)

  // Public-link conversation completion guard. The bespoke prompt is
  // expected to emit `[CONVERSATION_COMPLETE]` once the prospect has
  // finished. We POST the transcript to /api/demo/public/log exactly
  // once and never again, even if the marker re-appears in later
  // messages. Operator (authenticated) demos use the existing log paths
  // and ignore this entirely.
  const conversationCompleteRef = useRef(false)
  const sessionIdRef = useRef<string>(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

  const companyName =
    android.business_context?.company_name ||
    android.business_context?.businessName ||
    android.company_name ||
    "My Business"
  // Read the prospect name and opening service phrase off business_context so
  // the FIRST MESSAGE SENT fallback (legacy Androids only) renders a fully
  // personalised opener instead of the old "the same person" placeholder.
  const prospectName = android.business_context?.prospect_name || "person"
  const openingServicePhrase =
    android.business_context?.opening_service_phrase ||
    (android.business_context?.niche ? `getting a ${android.business_context.niche} quote` : "the service we discussed")

  // Bespoke Androids set an explicit opening_message that we render
  // verbatim as the first bubble. No regex extraction, no fallback.
  // Standard Androids (and legacy bespoke without opening_message) keep
  // the existing extractFirstMessage behavior unchanged.
  const firstAIMessage =
    android.is_bespoke && android.opening_message
      ? android.opening_message
      : extractFirstMessage(
          android.prompt || "",
          android.name,
          companyName,
          prospectName,
          openingServicePhrase,
        )

  const { messages, sendMessage, setMessages, status, error } = useChat({
    transport: new DefaultChatTransport(
      isPublic
        ? {
            // Public-link chat. The route resolves the android by token
            // server-side via anon-readable RLS; no session cookies used.
            api: "/api/demo/public/chat",
            body: { token: publicToken },
          }
        : {
            api: `/api/chat?androidId=${android.id}`,
          },
    ),
    onError: (error) => {
      console.error("[v0] Chat error:", error)
    },
    onResponse: (response) => {
      console.log("[v0] Chat response received:", response.status)
    },
    onFinish: ({ message, messages: finalMessages }) => {
      console.log("[v0] Chat finished:", message)

      // Public-link mode only: detect [CONVERSATION_COMPLETE] in the
      // assistant's just-finished message and post the transcript to
      // the public log endpoint. Standard (operator) demos take a
      // different code path and must not trigger here.
      if (!isPublic || conversationCompleteRef.current) return

      const finishedText = normalizeMessageText(message)
      if (!finishedText.includes("[CONVERSATION_COMPLETE]")) return

      conversationCompleteRef.current = true

      // `finalMessages` from onFinish is the authoritative transcript
      // including the just-finished assistant turn — no reconstruction
      // needed. Strip the marker from the persisted copy too so the
      // operator sees a clean transcript.
      const transcript = finalMessages.map((m) => ({
        id: m.id,
        role: m.role,
        text: stripCompletionMarker(normalizeMessageText(m)),
      }))

      fetch("/api/demo/public/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: publicToken,
          sessionId: sessionIdRef.current,
          messages: transcript,
          completedAt: new Date().toISOString(),
        }),
      }).catch((err) => {
        console.log("[v0] Public demo log POST failed:", err)
      })
    },
  })

  const isLoading = status === "in_progress"

  useEffect(() => {
    console.log("[v0] Chat status:", status)
    console.log("[v0] Messages count:", messages.length)
    if (error) {
      console.error("[v0] Chat error state:", error)
    }
  }, [status, messages, error])

  useEffect(() => {
    const isMobile = window.innerWidth < 768
    if (isMobile) {
      setIsBooting(false)
      setShowLogo(false)
      setShowPhone(true)
      setTimeout(() => {
        setShowTypingForFirst(true)
        setTimeout(() => {
          setShowTypingForFirst(false)
          setShowFirstMessage(true)
        }, 2000)
      }, 500)
      return
    }

    const logoTimer = setTimeout(() => {
      setShowLogo(false)
      setShowPhone(true)
    }, 2000)

    const bootTimer = setTimeout(() => {
      setIsBooting(false)
      setShowTypingForFirst(true)
      setTimeout(() => {
        setShowTypingForFirst(false)
        setShowFirstMessage(true)
      }, 2000)
    }, 2800)

    return () => {
      clearTimeout(logoTimer)
      clearTimeout(bootTimer)
    }
  }, [])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, showTypingForFirst, showFirstMessage])

  useEffect(() => {
    const checkStyles = () => {
      const messageEl = document.querySelector(".chat-message")
      if (messageEl) {
        const computed = window.getComputedStyle(messageEl)
        console.log("[v0] Message computed styles:", {
          color: computed.color,
          opacity: computed.opacity,
          mixBlendMode: computed.mixBlendMode,
          backgroundColor: computed.backgroundColor,
        })
      }
    }
    setTimeout(checkStyles, 3000)
  }, [])

  // Escape key to exit presentation mode. Disabled on public shareable
  // links — the only way out should be closing the browser tab.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && presentationMode && !isPublic) {
        setPresentationMode(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [presentationMode, isPublic])

  // Hide sidebar and header when in presentation mode
  useEffect(() => {
    const sidebar = document.querySelector('aside') || 
                    document.querySelector('[data-sidebar]') ||
                    document.querySelector('nav')
    
    const header = document.querySelector('header')

    if (presentationMode) {
      if (sidebar) (sidebar as HTMLElement).style.display = 'none'
      if (header) (header as HTMLElement).style.display = 'none'
    } else {
      if (sidebar) (sidebar as HTMLElement).style.display = ''
      if (header) (header as HTMLElement).style.display = ''
    }

    return () => {
      if (sidebar) (sidebar as HTMLElement).style.display = ''
      if (header) (header as HTMLElement).style.display = ''
    }
  }, [presentationMode])

  // Prevent body scrolling when in presentation mode
  useEffect(() => {
    if (presentationMode) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [presentationMode])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim() || isLoading) return

    console.log("[v0] Sending message:", input.trim())
    sendMessage({ text: input.trim() })
    setInput("")
  }

  const handleNewChat = () => {
    window.location.reload()
  }

  // Reset just the conversation in place — no API call, no navigation, no
  // page reload. Clears the useChat message buffer; the opening AI bubble
  // continues to render via showFirstMessage + firstAIMessage so the chat
  // looks identical to the post-boot state.
  const handleResetConfirm = () => {
    setMessages([])
    setInput("")
    setResetDialogOpen(false)
  }

  const handleBack = () => {
    router.push("/demo")
  }

  // Presentation mode - full screen overlay
  if (presentationMode) {
    return (
      <div 
        style={{ 
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 99999,
          background: '#080B0F',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {/* Exit button — top right corner, subtle. Hidden on public
            shareable links so the prospect can only close the demo by
            shutting the browser tab. Operators retain the exit affordance. */}
        {!isPublic && (
          <button
            onClick={() => setPresentationMode(false)}
            style={{
              position: 'absolute',
              top: '16px',
              right: '16px',
              zIndex: 100000,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              fontSize: '12px',
              color: 'rgba(255,255,255,0.4)',
              background: 'transparent',
              border: '0.5px solid rgba(255,255,255,0.15)',
              borderRadius: '6px',
              cursor: 'pointer',
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            Exit presentation
          </button>
        )}

        {/* Phone mockup centred. The outer column stacks the phone +
            "Powered by Aether Revive" caption directly underneath. */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', padding: '32px', gap: '16px' }}>
          {/* iPhone bezel — black ring around the inner screen, mimicking
              an iPhone 15-class device with Dynamic Island. */}
          <div
            className="relative"
            style={{
              borderRadius: "52px",
              padding: "10px",
              background: "linear-gradient(160deg, #1c1c1e 0%, #000000 50%, #1c1c1e 100%)",
              boxShadow:
                "0 30px 60px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06) inset, 0 0 25px rgba(8,159,239,0.18)",
              height: "85vh",
              maxHeight: "820px",
              width: "100%",
              maxWidth: "400px",
              display: "flex",
            }}
          >
            <div
              className="relative overflow-hidden"
              style={{
                borderRadius: "42px",
                backgroundColor: isDarkMode ? "#000000" : "#F4F4F6",
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
              }}
            >
              {/* Dynamic Island */}
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  top: "10px",
                  left: "50%",
                  transform: "translateX(-50%)",
                  width: "108px",
                  height: "32px",
                  borderRadius: "20px",
                  backgroundColor: "#000000",
                  zIndex: 5,
                }}
              />

              {/* iOS status bar — time on the left, signal/wifi/battery on
                  the right. Tucked around the Dynamic Island. */}
              <div
                aria-hidden
                style={{
                  height: "44px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 28px",
                  fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                  fontWeight: 600,
                  fontSize: "15px",
                  color: isDarkMode ? "#FFFFFF" : "#000000",
                  flexShrink: 0,
                  position: "relative",
                  zIndex: 6,
                }}
              >
                <span style={{ minWidth: "60px" }}>9:41</span>
                <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                  {/* Signal bars */}
                  <svg width="18" height="11" viewBox="0 0 18 11" fill="currentColor">
                    <rect x="0" y="7" width="3" height="4" rx="0.5" />
                    <rect x="5" y="5" width="3" height="6" rx="0.5" />
                    <rect x="10" y="2" width="3" height="9" rx="0.5" />
                    <rect x="15" y="0" width="3" height="11" rx="0.5" />
                  </svg>
                  {/* Wi-Fi */}
                  <svg width="16" height="11" viewBox="0 0 16 11" fill="currentColor">
                    <path d="M8 2.5c2.4 0 4.6 0.9 6.3 2.4l1.4-1.5C13.6 1.5 10.9 0.5 8 0.5S2.4 1.5 0.3 3.4l1.4 1.5C3.4 3.4 5.6 2.5 8 2.5zM8 5.5c1.6 0 3.1 0.6 4.2 1.6l1.4-1.5C12.1 4.3 10.1 3.5 8 3.5S3.9 4.3 2.4 5.6l1.4 1.5C4.9 6.1 6.4 5.5 8 5.5zM8 8.5c0.8 0 1.6 0.3 2.1 0.9L8 11l-2.1-1.6c0.5-0.6 1.3-0.9 2.1-0.9z" />
                  </svg>
                  {/* Battery */}
                  <div style={{ display: "flex", alignItems: "center" }}>
                    <div
                      style={{
                        width: "24px",
                        height: "11px",
                        border: `1px solid ${isDarkMode ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.4)"}`,
                        borderRadius: "3px",
                        padding: "1px",
                        position: "relative",
                      }}
                    >
                      <div
                        style={{
                          width: "75%",
                          height: "100%",
                          backgroundColor: isDarkMode ? "#FFFFFF" : "#000000",
                          borderRadius: "1.5px",
                        }}
                      />
                    </div>
                    <div
                      style={{
                        width: "1.5px",
                        height: "4px",
                        backgroundColor: isDarkMode ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.4)",
                        borderRadius: "0 1px 1px 0",
                        marginLeft: "1px",
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* iMessage-style contact header. Centred avatar + name +
                  "iMessage" tagline. Reset / dark toggle sit subtly in the
                  top-right of this row. */}
              <header
                className="flex-shrink-0 border-b"
                style={{
                  background: isDarkMode
                    ? "rgba(28,28,30,0.85)"
                    : "rgba(248,248,250,0.85)",
                  backdropFilter: "blur(20px)",
                  WebkitBackdropFilter: "blur(20px)",
                  borderColor: isDarkMode ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)",
                  padding: "8px 12px 12px 12px",
                  position: "relative",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px" }}>
                  {/* Contact monogram avatar */}
                  <div
                    aria-hidden
                    style={{
                      width: "44px",
                      height: "44px",
                      borderRadius: "50%",
                      background: "linear-gradient(135deg, #B0B4BC 0%, #6E7178 100%)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "#FFFFFF",
                      fontFamily: "-apple-system, BlinkMacSystemFont, sans-serif",
                      fontWeight: 500,
                      fontSize: "18px",
                      letterSpacing: "0.5px",
                    }}
                  >
                    {(android.name || "A").trim().charAt(0).toUpperCase()}
                  </div>
                  <div
                    style={{
                      fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                      fontSize: "13px",
                      fontWeight: 500,
                      color: isDarkMode ? "#FFFFFF" : "#000000",
                      lineHeight: 1.2,
                    }}
                  >
                    {android.name}
                  </div>
                  <div
                    style={{
                      fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                      fontSize: "11px",
                      color: isDarkMode ? "rgba(255,255,255,0.5)" : "rgba(60,60,67,0.6)",
                      lineHeight: 1,
                    }}
                  >
                    iMessage
                  </div>
                </div>
                <div
                  style={{
                    position: "absolute",
                    top: "8px",
                    right: "8px",
                    display: "flex",
                    alignItems: "center",
                    gap: "2px",
                  }}
                >
                  <Button
                    onClick={() => setResetDialogOpen(true)}
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Reset demo"
                    aria-label="Reset demo"
                    style={{ color: isDarkMode ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.4)" }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    onClick={() => setIsDarkMode(!isDarkMode)}
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-xs"
                    style={{ color: isDarkMode ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.4)" }}
                  >
                    {isDarkMode ? "☀" : "☾"}
                  </Button>
                </div>
              </header>

              {/* Chat messages */}
              <div
                className="flex-1 overflow-y-auto chat-window"
                style={{
                  backgroundColor: isDarkMode ? "#000000" : "#FFFFFF",
                  color: isDarkMode ? "#FFFFFF" : "#000000",
                  padding: "12px 16px",
                  overflowY: "auto",
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  isolation: "isolate",
                  filter: "none",
                }}
              >
                {showTypingForFirst && <TypingIndicator />}

                {showFirstMessage && (
                  <div
                    className="animate-message-slide-in chat-message"
                    data-role="assistant"
                    style={{
                      ...aiBubble,
                      alignSelf: "flex-start",
                    }}
                  >
                    <span style={{ color: "#FFFFFF", opacity: 1, mixBlendMode: "normal" }}>
                      {firstAIMessage}
                    </span>
                  </div>
                )}

                {messages.map((m, i) => {
                  const text = stripCompletionMarker(normalizeMessageText(m))
                  if (!text) return null
                  const isUser = m.role === "user"
                  return (
                    <div
                      key={i}
                      className="animate-message-slide-in chat-message"
                      data-role={isUser ? "user" : "assistant"}
                      style={{
                        ...(isUser ? userBubble : aiBubble),
                        alignSelf: isUser ? "flex-end" : "flex-start",
                        animationDelay: `${i * 100}ms`,
                      }}
                    >
                      <span style={{ color: "#FFFFFF", opacity: 1, mixBlendMode: "normal" }}>
                        {text}
                      </span>
                    </div>
                  )
                })}

                {isLoading && <TypingIndicator />}
                <div ref={messagesEndRef} />
              </div>

              {/* iOS-style input bar: rounded pill, send arrow on the right.
                  Bottom padding leaves room for the home indicator. */}
              <div
                className="flex-shrink-0"
                style={{
                  background: isDarkMode ? "#000000" : "#FFFFFF",
                  borderTop: `1px solid ${isDarkMode ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"}`,
                  padding: "8px 12px 22px 12px",
                }}
              >
                <form onSubmit={handleSubmit} style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                  <Input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={showFirstMessage ? "iMessage" : "Waiting…"}
                    disabled={isLoading || !showFirstMessage}
                    autoComplete="off"
                    className="rounded-full h-9 px-4 disabled:opacity-50"
                    style={{
                      backgroundColor: isDarkMode ? "#1c1c1e" : "#FFFFFF",
                      border: `1px solid ${isDarkMode ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.18)"}`,
                      color: isDarkMode ? "#FFFFFF" : "#000000",
                      fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                      fontSize: "15px",
                    }}
                  />
                  <button
                    type="submit"
                    disabled={isLoading || !input.trim() || !showFirstMessage}
                    aria-label="Send"
                    style={{
                      width: "30px",
                      height: "30px",
                      borderRadius: "50%",
                      border: "none",
                      backgroundColor: input.trim() && !isLoading && showFirstMessage ? "#007AFF" : isDarkMode ? "#3a3a3c" : "#D1D1D6",
                      color: "#FFFFFF",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: input.trim() && !isLoading && showFirstMessage ? "pointer" : "default",
                      transition: "background-color 0.15s ease",
                      flexShrink: 0,
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <path d="M7 11V3M7 3L3.5 6.5M7 3l3.5 3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </form>
              </div>

              {/* Home indicator pill at the very bottom of the screen */}
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  bottom: "6px",
                  left: "50%",
                  transform: "translateX(-50%)",
                  width: "134px",
                  height: "5px",
                  borderRadius: "3px",
                  backgroundColor: isDarkMode ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.35)",
                  zIndex: 5,
                }}
              />
            </div>
          </div>

          {/* Powered by Aether Revive — small caption directly beneath the
              phone. Kept neutral and unobtrusive. */}
          <div
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif",
              fontSize: "11px",
              fontWeight: 500,
              letterSpacing: "0.4px",
              color: "rgba(255,255,255,0.4)",
              textAlign: "center",
            }}
          >
            Powered by <span style={{ color: "#089FEF" }}>Aether Revive</span>
          </div>
        </div>

        {/* Reset confirmation — also rendered inside the presentation-mode
            early return so the reset button in the presentation header has
            a visible confirm dialog. z-index sits above the 99999 backdrop. */}
        {resetDialogOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-dialog-title-presentation"
            onClick={() => setResetDialogOpen(false)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 100001,
              background: "rgba(0,0,0,0.6)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#0F1318",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: "12px",
                padding: "20px 22px",
                maxWidth: "360px",
                width: "100%",
                boxShadow: "0 20px 50px rgba(0,0,0,0.5)",
              }}
            >
              <h2
                id="reset-dialog-title-presentation"
                style={{
                  color: "#FFFFFF",
                  fontSize: "16px",
                  fontWeight: 600,
                  margin: 0,
                  marginBottom: "16px",
                }}
              >
                Reset the conversation?
              </h2>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  onClick={() => setResetDialogOpen(false)}
                  className="hover:border-white/30 transition-colors"
                  style={{
                    padding: "8px 14px",
                    fontSize: "13px",
                    background: "transparent",
                    border: "1px solid rgba(255,255,255,0.15)",
                    borderRadius: "8px",
                    color: "rgba(255,255,255,0.7)",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleResetConfirm}
                  className="hover:bg-aether/90 transition-colors"
                  style={{
                    padding: "8px 14px",
                    fontSize: "13px",
                    background: "#089FEF",
                    border: "1px solid #089FEF",
                    borderRadius: "8px",
                    color: "#FFFFFF",
                    cursor: "pointer",
                    fontWeight: 500,
                  }}
                >
                  Reset
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center relative overflow-hidden"
      style={{
        background: isDarkMode
          ? "linear-gradient(180deg, #000000 0%, #020a12 100%)"
          : "radial-gradient(circle at center, #F8F8F8 0%, #EDEDED 100%)",
      }}
    >
      <div
        className="absolute inset-0 animate-breathing-glow"
        style={{
          background: isDarkMode
            ? "radial-gradient(circle at center, rgba(8,159,239,0.15) 0%, transparent 70%)"
            : "radial-gradient(circle at center, rgba(8,159,239,0.08) 0%, transparent 70%)",
        }}
      />

      {showLogo && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center animate-fade-in">
          <div className="relative">
            <div className="absolute inset-0 blur-3xl bg-aether opacity-40 animate-pulse-slow" />
            <h1 className="relative text-5xl font-bold text-white tracking-tight">
              RE:VIVE <span className="text-aether">by Aether</span>
            </h1>
          </div>
          <p className="mt-6 text-white/70 text-lg animate-typewriter overflow-hidden whitespace-nowrap border-r-2 border-aether">
            Initializing Android...
          </p>
          <div className="flex gap-2 mt-4">
            <div className="w-2 h-2 rounded-full bg-aether animate-pulse" style={{ animationDelay: "0ms" }} />
            <div className="w-2 h-2 rounded-full bg-aether animate-pulse" style={{ animationDelay: "200ms" }} />
            <div className="w-2 h-2 rounded-full bg-aether animate-pulse" style={{ animationDelay: "400ms" }} />
          </div>
        </div>
      )}

      {showPhone && (
        <div
          className={`relative z-10 w-full mx-4 md:mx-auto ${isBooting ? "animate-phone-scale-in" : ""}`}
          style={{
            maxWidth: "420px",
            padding: "16px",
            margin: "auto",
          }}
        >
          <div
            className="relative overflow-hidden"
            style={{
              borderRadius: "40px",
              backgroundColor: isDarkMode ? "#000000" : "#F4F4F6",
              boxShadow: isDarkMode
                ? "0 10px 30px rgba(0,0,0,0.5), 0 0 25px rgba(8,159,239,0.2)"
                : "0 10px 30px rgba(0,0,0,0.25)",
              height: "90vh",
              maxHeight: "800px",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                textAlign: "center",
                fontSize: "11px",
                color: isDarkMode ? "#999" : "#666",
                padding: "8px 0",
                backgroundColor: isDarkMode ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.02)",
                borderBottom: `1px solid ${isDarkMode ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)"}`,
              }}
            >
              ☕ Coffee Date Demo Mode — powered by Aether AI
            </div>

            <header
              className="flex-shrink-0 border-b px-4 py-4"
              style={{
                background: isDarkMode
                  ? "linear-gradient(180deg, #1a1a1a 0%, #0f0f0f 100%)"
                  : "linear-gradient(180deg, #FAFAFA 0%, #F5F5F5 100%)",
                borderColor: isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)",
              }}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-3">
                  {!isPublic && (
                    <Button
                      onClick={handleBack}
                      size="icon"
                      variant="ghost"
                      className="transition-all duration-300 h-8 w-8"
                      style={{
                        color: isDarkMode ? "#ffffff" : "#333333",
                      }}
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                  )}
                  <div>
                    <h1 className="text-lg font-semibold flex items-center gap-2" style={{ color: isDarkMode ? "#ffffff" : "#000000" }}>
                      <span>
                        {android.name} · {companyName}
                      </span>
                      {android.is_bespoke && (
                        <span
                          className="text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded uppercase"
                          style={{
                            backgroundColor: "rgba(0, 170, 255, 0.15)",
                            color: "#00AAFF",
                            border: "1px solid rgba(0, 170, 255, 0.3)",
                          }}
                        >
                          Bespoke
                        </span>
                      )}
                    </h1>
                    <p className="text-xs" style={{ color: isDarkMode ? "#999999" : "#666666" }}>
                      Coffee Date Demo
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setResetDialogOpen(true)}
                    title="Reset demo"
                    aria-label="Reset demo"
                    className="flex items-center justify-center h-8 w-8 rounded-lg border border-white/10 hover:border-white/20 transition-colors"
                    style={{ color: isDarkMode ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)" }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  {!isPublic && (
                    <button
                      onClick={() => setLinkModalOpen(true)}
                      className="flex items-center gap-2 px-3 py-1.5 text-sm border border-white/10 hover:border-white/20 rounded-lg transition-colors"
                      style={{
                        color: linkedProspectId
                          ? "#00AAFF"
                          : isDarkMode
                            ? "rgba(255,255,255,0.5)"
                            : "rgba(0,0,0,0.5)",
                      }}
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {linkedProspectId ? "Prospect linked" : "Link prospect"}
                    </button>
                  )}
                  <button
                    onClick={() => setPresentationMode(true)}
                    className="flex items-center gap-2 px-3 py-1.5 text-sm text-white/50 hover:text-white border border-white/10 hover:border-white/20 rounded-lg transition-colors"
                    style={{ color: isDarkMode ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)" }}
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <rect x="1" y="2" width="12" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
                      <path d="M5 11v1.5M9 11v1.5M3.5 12.5h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                    </svg>
                    Present
                  </button>
                  <Button
                    onClick={() => setIsDarkMode(!isDarkMode)}
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    style={{ color: isDarkMode ? "#ffffff" : "#333333" }}
                  >
                    {isDarkMode ? "☀️" : "🌙"}
                  </Button>
                  {!isPublic && (
                    <Button
                      onClick={handleNewChat}
                      size="sm"
                      variant="ghost"
                      className="text-aether hover:bg-aether/10 hover:text-aether transition-all duration-300"
                    >
                      <RefreshCw className="h-4 w-4 mr-1" />
                      New Chat
                    </Button>
                  )}
                </div>
              </div>
            </header>

            <div
              className="flex-1 overflow-y-auto px-4 py-6 space-y-4 chat-window"
              style={{
                backgroundColor: "#FFFFFF",
                color: "#000000",
                padding: "20px",
                overflowY: "auto",
                height: "100%",
                isolation: "isolate",
                filter: "none",
                boxShadow: "inset 0 -2px 4px rgba(0,0,0,0.06)",
              }}
            >
              {showTypingForFirst && <TypingIndicator />}

              {showFirstMessage && (
                <div
                  className="animate-message-slide-in chat-message"
                  data-role="assistant"
                  style={{
                    ...aiBubble,
                    alignSelf: "flex-start",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                  }}
                >
                  <span
                    style={{
                      color: "#000000",
                      opacity: 1,
                      mixBlendMode: "normal",
                    }}
                  >
                    {firstAIMessage}
                  </span>
                </div>
              )}

              {messages.map((m, i) => {
                const text = stripCompletionMarker(normalizeMessageText(m))
                if (!text) return null
                const isUser = m.role === "user"
                return (
                  <div
                    key={i}
                    className="animate-message-slide-in chat-message"
                    data-role={isUser ? "user" : "assistant"}
                    style={{
                      ...(isUser ? userBubble : aiBubble),
                      alignSelf: isUser ? "flex-end" : "flex-start",
                      animationDelay: `${i * 100}ms`,
                      boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                    }}
                  >
                    <span
                      style={{
                        color: isUser ? "#FFFFFF" : "#000000",
                        opacity: 1,
                        mixBlendMode: "normal",
                      }}
                    >
                      {text}
                    </span>
                  </div>
                )
              })}

              {isLoading && <TypingIndicator />}
              <div ref={messagesEndRef} />
            </div>

            <div
              className="flex-shrink-0 border-t px-4 py-3"
              style={{
                background: isDarkMode
                  ? "linear-gradient(180deg, #0f0f0f 0%, #1a1a1a 100%)"
                  : "linear-gradient(180deg, #F5F5F5 0%, #FAFAFA 100%)",
                borderColor: isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)",
                borderBottomLeftRadius: "40px",
                borderBottomRightRadius: "40px",
                padding: "12px 16px",
              }}
            >
              <form onSubmit={handleSubmit} className="flex gap-2 mb-2">
                <Input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={showFirstMessage ? "Type as the prospect…" : "Waiting for Android..."}
                  disabled={isLoading || !showFirstMessage}
                  autoComplete="off"
                  className="rounded-full h-11 px-4 transition-all duration-300 disabled:opacity-50"
                  style={{
                    backgroundColor: isDarkMode ? "#1a1a1a" : "#FFFFFF",
                    borderColor: isDarkMode ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)",
                    color: isDarkMode ? "#ffffff" : "#000000",
                  }}
                />
                <Button
                  type="submit"
                  disabled={isLoading || !input.trim() || !showFirstMessage}
                  size="icon"
                  className="bg-aether text-white hover:bg-aether/90 hover:shadow-[0_0_20px_rgba(8,159,239,0.5)] hover:scale-105 rounded-full h-11 w-11 transition-all duration-300 disabled:opacity-50 disabled:hover:scale-100"
                >
                  <Send className="h-4 w-4" />
                </Button>
              </form>
              <p className="text-[10px] text-center" style={{ color: isDarkMode ? "#666666" : "#999999" }}>
                Powered by RE:VIVE Chat System • Built with Aether AI
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Prospect-linking modal. Only mounted in operator (authenticated)
          mode — the public-link variant has no userId, no prospects, and
          no operator UI. */}
      {!isPublic && userId && (
        <DemoLinkProspectModal
          open={linkModalOpen}
          onOpenChange={setLinkModalOpen}
          userId={userId}
          androidId={android.id}
          onLinked={(id) => setLinkedProspectId(id)}
        />
      )}

      {/* Reset-demo confirmation. Inline overlay (no shadcn AlertDialog in
          this project) so it stays self-contained and matches the rest of
          the demo screen's overlay pattern. Confirming clears the useChat
          message buffer; the opening message remains because it's rendered
          from extractFirstMessage(), not stored in `messages`. */}
      {resetDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-dialog-title"
          onClick={() => setResetDialogOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100001,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#0F1318",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: "12px",
              padding: "20px 22px",
              maxWidth: "360px",
              width: "100%",
              boxShadow: "0 20px 50px rgba(0,0,0,0.5)",
            }}
          >
            <h2
              id="reset-dialog-title"
              style={{
                color: "#FFFFFF",
                fontSize: "16px",
                fontWeight: 600,
                margin: 0,
                marginBottom: "16px",
              }}
            >
              Reset the conversation?
            </h2>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                onClick={() => setResetDialogOpen(false)}
                className="hover:border-white/30 transition-colors"
                style={{
                  padding: "8px 14px",
                  fontSize: "13px",
                  background: "transparent",
                  border: "1px solid rgba(255,255,255,0.15)",
                  borderRadius: "8px",
                  color: "rgba(255,255,255,0.7)",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleResetConfirm}
                className="hover:bg-aether/90 transition-colors"
                style={{
                  padding: "8px 14px",
                  fontSize: "13px",
                  background: "#089FEF",
                  border: "1px solid #089FEF",
                  borderRadius: "8px",
                  color: "#FFFFFF",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
