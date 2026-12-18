import { useCallback, useEffect, useRef, useState } from 'react'
import { startLiveVoice, WrongPassphraseError } from '../lib/liveVoice'
import type { VoiceStatus } from '../types'

interface Options {
  muted: boolean
  onTurn: (userText: string, jarvisText: string) => void
}

export function useLiveVoice({ muted, onTurn }: Options) {
  /** null while no live session is running */
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const [error, setError] = useState('')
  // Memory only, never storage: a page reload asks again (a password manager can fill it in).
  const passphraseRef = useRef('')
  const [needsPassphrase, setNeedsPassphrase] = useState(true)
  const stopRef = useRef<(() => void) | null>(null)
  const mutedRef = useRef(muted)
  const onTurnRef = useRef(onTurn)
  useEffect(() => {
    mutedRef.current = muted
    onTurnRef.current = onTurn
  })

  const start = useCallback((entered?: string) => {
    if (stopRef.current) return
    if (entered) passphraseRef.current = entered
    setError('')
    stopRef.current = startLiveVoice({
      passphrase: passphraseRef.current,
      isMuted: () => mutedRef.current,
      onStatus: (next) => {
        // "listening" means the server accepted the passphrase, so stop asking for it.
        if (next === 'listening') setNeedsPassphrase(false)
        setStatus(next)
      },
      onTurn: (user, jarvis) => onTurnRef.current(user, jarvis),
      onEnd: (err) => {
        stopRef.current = null
        if (err instanceof WrongPassphraseError) setNeedsPassphrase(true)
        setStatus(null)
        setError(err?.message ?? '')
      },
    })
  }, [])

  const stop = useCallback(() => stopRef.current?.(), [])
  useEffect(() => stop, [stop])

  return { status, error, needsPassphrase, start, stop }
}
