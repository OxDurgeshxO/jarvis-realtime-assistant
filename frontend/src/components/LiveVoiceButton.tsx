import { useRef, type FormEvent } from 'react'
import { liveVoicePassphrase } from '../lib/flags'

interface Props {
  active: boolean
  error: string
  onStart: (passphrase: string) => void
  onStop: () => void
}

export default function LiveVoiceButton({ active, error, onStart, onStop }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  const handleClick = () => {
    const saved = liveVoicePassphrase.get()
    if (active) onStop()
    else if (saved) onStart(saved)
    else dialogRef.current?.showModal()
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const passphrase = String(new FormData(form).get('passphrase') ?? '').trim()
    form.reset()
    dialogRef.current?.close()
    if (passphrase) onStart(passphrase)
  }

  return (
    <>
      {error && (
        <span role="alert" className="text-[11px] text-red-300">
          {error}
        </span>
      )}
      <button
        type="button"
        onClick={handleClick}
        aria-pressed={active}
        className={`px-2.5 py-1 rounded border text-[10px] font-mono tracking-wider transition ${
          active
            ? 'border-red-400/50 bg-red-500/10 text-red-300'
            : 'border-cyan-400/30 text-cyan-300 hover:bg-cyan-400/10'
        }`}
      >
        {active ? 'END LIVE' : 'GEMINI LIVE'}
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby="live-voice-title"
        className="m-auto w-80 max-w-[90vw] rounded-lg border border-cyan-400/30 bg-slate-950 p-5 text-[#cfe8ff] backdrop:bg-black/70"
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <h2 id="live-voice-title" className="font-display text-sm text-cyan-200">
            Gemini Live voice
          </h2>
          <label className="flex flex-col gap-1.5 text-xs text-cyan-100">
            Owner passphrase
            <input
              name="passphrase"
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              className="rounded border border-cyan-400/40 bg-slate-900 px-2 py-1.5 text-sm"
            />
          </label>
          <p className="text-xs text-cyan-100/80">It is saved in this browser only.</p>
          <div className="flex justify-end gap-2 text-xs">
            <button type="button" onClick={() => dialogRef.current?.close()} className="px-3 py-1.5">
              Cancel
            </button>
            <button type="submit" className="rounded border border-cyan-400/50 bg-cyan-400/10 px-3 py-1.5">
              Start
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
