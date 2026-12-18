import { useCallback, useEffect, useRef, useState } from 'react'
import { startLiveVoice, WrongPassphraseError } from '../lib/liveVoice'
import { liveVoicePassphrase } from '../lib/flags'
import type { VoiceStatus } from '../types'

interface Options {
  muted: boolean
  onTurn: (userText: string, jarvisText: string) => void
}

export function useLiveVoice({ muted, onTurn }: Options) {
  /** null while no live session is running */
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const [error, setError] = useState('')
  const stopRef = useRef<(() => void) | null>(null)
  const mutedRef = useRef(muted)
  const onTurnRef = useRef(onTurn)
  useEffect(() => {
    mutedRef.current = muted
    onTurnRef.current = onTurn
  })

  const start = useCallback((passphrase: string) => {
    if (stopRef.current) return
    setError('')
    stopRef.current = startLiveVoice({
      passphrase,
      isMuted: () => mutedRef.current,
      onStatus: (next) => {
        // "listening" means the server accepted the passphrase, so it is safe to remember.
        if (next === 'listening') liveVoicePassphrase.set(passphrase)
        setStatus(next)
      },
      onTurn: (user, jarvis) => onTurnRef.current(user, jarvis),
      onEnd: (err) => {
        stopRef.current = null
        if (err instanceof WrongPassphraseError) liveVoicePassphrase.clear()
        setStatus(null)
        setError(err?.message ?? '')
      },
    })
  }, [])

  const stop = useCallback(() => stopRef.current?.(), [])
  useEffect(() => stop, [stop])

  return { status, error, start, stop }
}
