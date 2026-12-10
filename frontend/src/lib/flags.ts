/**
 * Flag: send chat to the FastAPI backend over /ws/chat.
 * Owner: @OxDurgeshxO. Expires 2027-03-01: then remove the flag or the feature.
 * Default: on with `npm run dev`, off in production builds.
 * Override without redeploying: localStorage.setItem('jarvis.backendChat', 'off') (or 'on'), then reload.
 */
export function backendChatEnabled(): boolean {
  const override = localStorage.getItem('jarvis.backendChat')
  return override ? override === 'on' : import.meta.env.DEV
}
