// Browsers stop animation frames in a window that is hidden or covered, and slow
// its timers to once a second. The host runs the fight for both players, so that
// would freeze the duel for everyone. Timers inside a worker keep their pace.
export function startTicker(tick: () => void, ms = 16): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }))
    const worker = new Worker(url)
    URL.revokeObjectURL(url)
    worker.onmessage = tick
    return () => worker.terminate()
  } catch {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  }
}
