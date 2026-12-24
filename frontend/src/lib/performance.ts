import type { PerfSnapshot } from '@/types'

interface MemoryInfo {
  usedJSHeapSize: number
  totalJSHeapSize: number
  jsHeapSizeLimit: number
}

export function perfSnapshot(fps: number, msPerFrame: number): PerfSnapshot {
  const mem = (performance as unknown as { memory?: MemoryInfo }).memory
  return {
    fps,
    msPerFrame,
    memoryUsedMB: mem ? mem.usedJSHeapSize / 1048576 : 0,
    memoryTotalMB: mem ? mem.totalJSHeapSize / 1048576 : 0,
    jsHeapLimitMB: mem ? mem.jsHeapSizeLimit / 1048576 : 0,
    memorySupported: !!mem,
  }
}

/** Counts frames for half a second. Resolves to null when the tab draws nothing, for example in the background. */
export function samplePerformance(durationMs = 500): Promise<PerfSnapshot | null> {
  return new Promise((resolve) => {
    let frames = 0
    const start = performance.now()
    let raf = requestAnimationFrame(function tick() {
      frames++
      raf = requestAnimationFrame(tick)
    })
    setTimeout(() => {
      cancelAnimationFrame(raf)
      const elapsed = performance.now() - start
      resolve(frames ? perfSnapshot((frames * 1000) / elapsed, elapsed / frames) : null)
    }, durationMs)
  })
}
