import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import MessageList from './MessageList'
import MessageInput from './MessageInput'
import VoiceButton from './VoiceButton'
import ArcReactor from './ArcReactor'
import ThinkingOrb from './ThinkingOrb'
import LiquidGlassWrapper from './LiquidGlassWrapper'
import SystemPanel from './SystemPanel'
import PerformancePanel from './PerformancePanel'
import CommandHints from './CommandHints'
import { useWebSocket } from '../hooks/useWebSocket'
import { useAudioPlayer } from '../hooks/useAudioPlayer'
import { useSpeech } from '../hooks/useSpeech'
import { useMicAnalyser } from '../hooks/useMicAnalyser'
import { gatherSystemInfo } from '../lib/systemInfo'
import { samplePerformance } from '../lib/performance'
import { isAboutDevice, processCommand, type BrainContext, type BrainResult } from '../lib/brain'
import type { Message, WsMessage, VoiceStatus, SystemInfo } from '../types'
import { backendChatEnabled, liveVoiceEnabled } from '../lib/flags'
import { useLiveVoice } from '../hooks/useLiveVoice'
import LiveVoiceButton from './LiveVoiceButton'

let msgCounter = 0
const getMsgId = () => `msg-${msgCounter++}-${Date.now()}`

export default function ChatContainer() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'system-welcome',
      role: 'jarvis',
      content: "J.A.R.V.I.S. neural link online. All telemetry systems nominal, sir. How may I assist you?",
      text: "J.A.R.V.I.S. neural link online. All telemetry systems nominal, sir. How may I assist you?",
      timestamp: Date.now(),
      time: Date.now(),
    },
  ])
  const [thinking, setThinking] = useState(false)
  const [aiStatus, setAiStatus] = useState('')
  const [hudMode, setHudMode] = useState(true)
  const [muted, setMuted] = useState(false)
  const [system, setSystem] = useState<SystemInfo | null>(null)
  const [scanning, setScanning] = useState(false)

  const messagesRef = useRef<Message[]>(messages)
  const systemRef = useRef<SystemInfo | null>(null)
  const mutedRef = useRef(muted)
  const isConnectedRef = useRef(false)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  // Gemini Live voice (owner only). Its captions are added to the chat after each turn.
  const [showLive] = useState(liveVoiceEnabled)
  const live = useLiveVoice({
    muted,
    onTurn: (userText, jarvisText) => {
      const now = Date.now()
      const turn = (role: Message['role'], text: string): Message[] =>
        text ? [{ id: getMsgId(), role, content: text, text, timestamp: now, time: now }] : []
      setMessages((prev) => [...prev, ...turn('user', userText), ...turn('jarvis', jarvisText)])
    },
  })
  const liveActive = live.status !== null

  // Typed replies stay silent during a live session, so two voices never overlap.
  useEffect(() => {
    mutedRef.current = muted || liveActive
  }, [muted, liveActive])

  useEffect(() => {
    systemRef.current = system
  }, [system])

  const { playAudio } = useAudioPlayer()

  // System telemetry scanner
  const scanSystem = useCallback(async () => {
    setScanning(true)
    try {
      const info = await gatherSystemInfo()
      setSystem(info)
    } finally {
      setScanning(false)
    }
  }, [])

  useEffect(() => {
    scanSystem()
  }, [scanSystem])

  // Speech hooks (Web Speech API Recognition + Synthesis)
  const processRef = useRef<(raw: string) => void>(() => {})
  const onTranscript = useCallback((text: string) => {
    processRef.current(text)
  }, [])

  const speech = useSpeech({ onTranscript })
  const micLevelRef = useMicAnalyser(speech.listening)
  const fallbackLevelRef = useRef(0.15)

  // Determine current Voice/Reactor Status
  const voiceStatus: VoiceStatus = useMemo(() => {
    if (live.status) return live.status
    if (speech.listening) return 'listening'
    if (thinking) return 'thinking'
    if (speech.speaking) return 'speaking'
    return 'idle'
  }, [live.status, speech.listening, thinking, speech.speaking])

  const speakRef = useRef(speech.speak)
  speakRef.current = speech.speak

  // WebSocket support (for optional backend server)
  const handleBinaryAudio = useCallback(
    (data: ArrayBuffer) => {
      const blob = new Blob([data], { type: 'audio/webm;codecs=opus' })
      playAudio(blob)
    },
    [playAudio]
  )

  const handleWsMessage = useCallback((msg: WsMessage) => {
    switch (msg.type) {
      case 'token':
        setMessages((prev) => {
          const last = prev[prev.length - 1]
          if (last?.role === 'jarvis' || last?.role === 'assistant') {
            const updatedContent = (last.content || last.text || '') + msg.content
            return [
              ...prev.slice(0, -1),
              { ...last, content: updatedContent, text: updatedContent },
            ]
          }
          return [
            ...prev,
            {
              id: getMsgId(),
              role: 'jarvis',
              content: msg.content,
              text: msg.content,
              timestamp: Date.now(),
              time: Date.now(),
            },
          ]
        })
        break
      case 'done': {
        setThinking(false)
        setAiStatus('')
        const last = messagesRef.current[messagesRef.current.length - 1]
        if (last?.role === 'jarvis' && !mutedRef.current) {
          speakRef.current(last.content || last.text || '')
        }
        break
      }
      case 'error':
        setThinking(false)
        setAiStatus('')
        setMessages((prev) => [
          ...prev,
          {
            id: getMsgId(),
            role: 'system',
            content: `Error: ${msg.content}`,
            text: `Error: ${msg.content}`,
            timestamp: Date.now(),
            time: Date.now(),
          },
        ])
        break
      case 'transcript':
        processRef.current(msg.content)
        break
    }
  }, [])

  const { connect, send, disconnect, isConnected } = useWebSocket(
    handleWsMessage,
    handleBinaryAudio
  )

  isConnectedRef.current = isConnected

  // Connect once on mount. If no backend answers, chat stays in the browser.
  useEffect(() => {
    if (!backendChatEnabled()) return
    connect('/ws/chat')
    return disconnect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A dropped connection must not leave the UI stuck on "thinking".
  useEffect(() => {
    if (!isConnected) setThinking(false)
  }, [isConnected])

  // Primary turn processor: executes commands, web actions, Wikipedia knowledge, and spoken response
  const processUserTurn = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim()
      if (!clean) return

      // Handle simple "Jarvis" wake call
      if (clean.toLowerCase() === 'jarvis') {
        setThinking(true)
        setTimeout(() => {
          const ack = "Yes, sir? I am online and listening."
          setMessages((prev) => [
            ...prev,
            {
              id: getMsgId(),
              role: 'jarvis',
              content: ack,
              text: ack,
              timestamp: Date.now(),
              time: Date.now(),
            },
          ])
          if (!mutedRef.current) speech.speak(ack)
          setThinking(false)
        }, 300)
        return
      }

      // Add user message to conversation
      setMessages((prev) => [
        ...prev,
        {
          id: getMsgId(),
          role: 'user',
          content: clean,
          text: clean,
          timestamp: Date.now(),
          time: Date.now(),
        },
      ])

      if (speech.speaking) speech.cancelSpeak()
      setThinking(true)
      setAiStatus('Processing neural command...')

      // If backend WebSocket is active, attempt to send through WS
      if (isConnectedRef.current) {
        send(clean)
        return
      }

      // Standalone intelligent processing via brain.ts
      const convo: BrainContext['history'] = messagesRef.current
        .filter((m) => m.role === 'user' || m.role === 'jarvis' || m.role === 'assistant')
        .slice(-10)
        .map((m) => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.content || m.text || '',
          device: m.device,
        }))

      const ctx: BrainContext = {
        system: systemRef.current,
        performance: isAboutDevice(clean) ? await samplePerformance() : null,
        history: convo,
        aiEnabled: true,
      }

      let res: BrainResult
      try {
        res = await processCommand(clean, ctx, (status) => setAiStatus(status))
      } catch {
        res = {
          text: "My apologies, sir. I encountered a minor disruption while analyzing that request.",
          source: "fallback",
          url: `https://www.google.com/search?q=${encodeURIComponent(clean)}`,
        }
      }

      setAiStatus('')

      // Explicit "open" and "search" commands open a tab. Anything else only shows a link.
      let link: { url: string; label: string } | undefined
      if (res.url) {
        let label = res.source === 'fallback' ? 'Search the Web' : 'Read on Wikipedia'
        if (res.action === 'open' || res.action === 'search') {
          try {
            window.open(res.url, '_blank', 'noopener,noreferrer')
          } catch {
            /* browser popup blocked */
          }
          label = res.action === 'search' ? 'View Web Search Results' : 'Open Link'
        }
        link = { url: res.url, label }
      }

      const replyText = res.text
      await new Promise((r) => setTimeout(r, 200))

      setMessages((prev) => [
        ...prev,
        {
          id: getMsgId(),
          role: 'jarvis',
          content: replyText,
          text: replyText,
          timestamp: Date.now(),
          time: Date.now(),
          link,
          device: res.device,
        },
      ])

      if (!mutedRef.current) {
        speech.speak(replyText)
      }
      setThinking(false)
    },
    [send, speech]
  )

  processRef.current = processUserTurn

  const startLive = (passphrase?: string) => {
    speech.cancelSpeak()
    if (speech.listening) speech.stopListening()
    live.start(passphrase)
  }

  // Toggle voice recognition
  const handleVoiceToggle = useCallback(() => {
    if (liveActive) {
      live.stop()
      return
    }
    if (speech.listening) {
      if (speech.wakeMode) speech.stopWakeMode()
      else speech.stopListening()
    } else {
      if (speech.speaking) speech.cancelSpeak()
      speech.listen()
    }
  }, [speech, liveActive, live])

  // Toggle wake word hands-free mode
  const handleWakeToggle = useCallback(() => {
    if (speech.wakeMode) speech.stopWakeMode()
    else speech.startWakeMode()
  }, [speech])

  return (
    <div className="flex flex-col h-dvh bg-[var(--jarvis-bg)] text-[#cfe8ff] overflow-hidden">
      {/* HUD Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-2.5 border-b border-cyan-400/20 bg-slate-950/80 backdrop-blur-md shrink-0 z-20">
        <div className="flex items-center gap-3">
          <div className="h-3 w-3 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_10px_#38e1ff]" />
          <h1 className="font-display text-base font-bold tracking-widest sm:tracking-[0.25em] text-cyan-200 text-glow">
            J.A.R.V.I.S.
          </h1>
          <span className="hidden sm:inline-block text-[10px] uppercase tracking-widest text-cyan-400/60 border-l border-cyan-400/20 pl-3">
            Realtime Neural Core
          </span>
          {aiStatus && (
            <span className="text-[11px] font-mono text-cyan-300 animate-pulse ml-2 hidden md:inline">
              [{aiStatus}]
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {showLive && (
            <LiveVoiceButton
              active={liveActive}
              error={live.error}
              needsPassphrase={live.needsPassphrase}
              onStart={startLive}
              onStop={live.stop}
            />
          )}

          {/* Wake word toggle */}
          <button
            onClick={handleWakeToggle}
            disabled={liveActive || !speech.recognitionSupported}
            aria-pressed={speech.wakeMode}
            title={speech.wakeMode ? 'Wake word active (Say "Jarvis")' : 'Wake word inactive'}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[10px] font-mono tracking-wider transition disabled:opacity-40 ${
              speech.wakeMode
                ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.2)]'
                : 'border-cyan-400/30 text-cyan-300/60 hover:text-cyan-200 hover:bg-cyan-400/10'
            }`}
          >
            <span>WAKE<span className="hidden sm:inline"> WORD</span>: {speech.wakeMode ? 'ON' : 'OFF'}</span>
          </button>

          {/* Mute voice output toggle */}
          <button
            onClick={() => {
              if (speech.speaking) speech.cancelSpeak()
              setMuted((m) => !m)
            }}
            title={muted ? 'Jarvis voice muted' : 'Jarvis voice unmuted'}
            className={`p-1.5 rounded border text-xs transition ${
              muted
                ? 'border-red-400/40 bg-red-500/10 text-red-300'
                : 'border-cyan-400/30 text-cyan-300 hover:bg-cyan-400/10'
            }`}
          >
            {muted ? '🔇' : '🔊'}
          </button>

          {/* HUD Mode Toggle Button */}
          <button
            onClick={() => setHudMode((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1 rounded border border-cyan-400/30 text-[11px] font-display uppercase tracking-wider text-cyan-300 hover:bg-cyan-400/10 transition"
          >
            <span className="sm:hidden">{hudMode ? '◈ HUD' : '◇ Chat'}</span>
            <span className="hidden sm:inline">{hudMode ? '◈ Cockpit HUD' : '◇ Minimal Chat'}</span>
          </button>

          {/* Connection badge */}
          <div className="flex items-center gap-2 border border-cyan-400/20 bg-cyan-400/5 px-2.5 py-1 rounded-full text-xs">
            <div
              className={`w-2 h-2 rounded-full ${
                isConnected
                  ? 'bg-green-400 shadow-[0_0_6px_#44ff88]'
                  : 'bg-cyan-400 shadow-[0_0_6px_#38e1ff]'
              }`}
            />
            <span className="sr-only sm:not-sr-only text-[11px] text-cyan-300/80">
              {isConnected ? 'LIVE WS' : 'NEURAL CORE'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Cockpit Area */}
      <div className="flex-1 flex flex-col overflow-hidden relative hud-grid">
        {/* Top telemetry & Arc Reactor grid when HUD mode is active */}
        {hudMode && (
          <div className="shrink-0 max-h-[45dvh] overflow-y-auto p-4 border-b border-cyan-400/15 bg-slate-950/50 backdrop-blur-sm">
            <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              {/* Left: System Panel */}
              <div className="hidden md:block max-h-[36dvh] overflow-y-auto">
                <SystemPanel system={system} scanning={scanning} onRescan={scanSystem} />
              </div>

              {/* Center: Arc Reactor & Liquid Glass HUD */}
              <div className="flex flex-col items-center justify-center py-1">
                <LiquidGlassWrapper className="p-3 rounded-3xl flex flex-col items-center">
                  <div className="relative">
                    <ArcReactor
                      mode={voiceStatus}
                      levelRef={speech.listening ? micLevelRef : fallbackLevelRef}
                      size={200}
                    />
                  </div>
                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="text-[10px] uppercase tracking-widest text-cyan-300/60 font-mono">NEURAL CORE:</span>
                    <span className="font-display text-xs font-bold uppercase tracking-wider text-cyan-200 text-glow">
                      {voiceStatus}
                    </span>
                    {speech.interim && (
                      <span className="text-[11px] font-mono text-cyan-300/90 italic truncate max-w-[200px]">
                        "{speech.interim}"
                      </span>
                    )}
                  </div>
                </LiquidGlassWrapper>
              </div>

              {/* Right: Performance Panel */}
              <div className="hidden md:block max-h-[36dvh] overflow-y-auto">
                <PerformancePanel />
              </div>
            </div>
          </div>
        )}

        {/* Message Log */}
        <div className="flex-1 overflow-y-auto min-h-0 bg-black/30">
          <MessageList messages={messages} isStreaming={thinking} />
        </div>

        {/* Command Hints Bar */}
        <div className="px-6 py-2 border-t border-cyan-400/10 bg-slate-950/40 backdrop-blur-sm overflow-x-auto">
          <CommandHints onCommand={processUserTurn} />
        </div>

        {/* Console Input Bar */}
        <div className="flex items-center gap-3 px-6 py-3 border-t border-cyan-400/20 bg-slate-950/80 backdrop-blur-md shrink-0">
          <div className="hidden sm:block">
            <ThinkingOrb status={voiceStatus} levelRef={speech.listening ? micLevelRef : fallbackLevelRef} size={36} />
          </div>
          <VoiceButton
            status={voiceStatus}
            onToggle={handleVoiceToggle}
            disabled={thinking}
            unsupported={!speech.recognitionSupported && !liveActive}
          />
          <div className="flex-1">
            <MessageInput onSend={processUserTurn} busy={thinking} />
          </div>
        </div>
        {speech.error && (
          <p role="alert" className="px-6 pb-2 bg-slate-950/80 text-xs text-red-300">
            {speech.error}
          </p>
        )}
        <p className="px-6 pb-2 bg-slate-950/80 text-[11px] leading-snug text-cyan-200/70">
          {!isConnected && 'Open questions are sent to Pollinations AI, and factual ones also to Wikipedia. '}
          {!speech.recognitionSupported && 'This browser has no voice input.'}
        </p>
      </div>
    </div>
  )
}