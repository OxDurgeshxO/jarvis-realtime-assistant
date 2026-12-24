/** Runs `start` while the element is on screen (not `display: none`), and its returned stop function when it leaves. */
export function runWhileVisible(el: Element, start: () => () => void): () => void {
  let stop: (() => void) | undefined
  const observer = new IntersectionObserver((entries) => {
    if (entries[entries.length - 1].isIntersecting) {
      stop ??= start()
    } else {
      stop?.()
      stop = undefined
    }
  })
  observer.observe(el)
  return () => {
    observer.disconnect()
    stop?.()
  }
}

const IDLE_FRAME_MS = 1000 / 30

/**
 * Animates a canvas only while it is visible, at about 30 fps when idle.
 * With "reduce motion" on, it draws one still frame instead. Call `redraw` after a colour change.
 */
export function startCanvasLoop(
  canvas: HTMLCanvasElement,
  draw: (seconds: number) => void,
  isIdle: () => boolean
): { redraw: () => void; stop: () => void } {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  const animate = () => {
    if (reduceMotion.matches) {
      draw(0)
      return () => {}
    }
    let last = performance.now()
    let raf = requestAnimationFrame(function tick(now) {
      raf = requestAnimationFrame(tick)
      const elapsed = now - last
      // The 2 ms margin keeps timer jitter from skipping an extra frame.
      if (isIdle() && elapsed < IDLE_FRAME_MS - 2) return
      last = now
      draw(Math.min(Math.max(elapsed, 0), 100) / 1000)
    })
    return () => cancelAnimationFrame(raf)
  }

  let stopWatching = runWhileVisible(canvas, animate)
  const restart = () => {
    stopWatching()
    stopWatching = runWhileVisible(canvas, animate)
  }
  reduceMotion.addEventListener('change', restart)

  return {
    redraw: () => {
      if (reduceMotion.matches) draw(0)
    },
    stop: () => {
      reduceMotion.removeEventListener('change', restart)
      stopWatching()
    },
  }
}
