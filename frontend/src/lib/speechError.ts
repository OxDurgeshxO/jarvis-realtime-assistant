/** Message for a SpeechRecognition error code, or null when it is harmless (silence, or we stopped it). */
export function speechErrorMessage(code: string): string | null {
  switch (code) {
    case 'no-speech':
    case 'aborted':
      return null
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow the microphone in your browser settings, then try again.'
    case 'audio-capture':
      return 'No microphone was found. Connect one, then try again.'
    case 'network':
      return 'Speech recognition could not reach its service. Check your internet connection.'
    default:
      return 'Voice input stopped working. Try again, or type your message.'
  }
}
