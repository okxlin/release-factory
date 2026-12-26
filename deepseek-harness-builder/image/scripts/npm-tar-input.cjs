'use strict'

// tar can stop at its archive EOF before the source finishes its integrity check.
// Borrow its iterator without cancelling it, and drain only after tar succeeds.
// Source: https://github.com/isaacs/node-tar/blob/v8.2.1/src/entries.ts
async function withTarInput (source, consume) {
  const iterator = source[Symbol.asyncIterator]()
  let sourceError
  let done = false
  let viewClosed = false
  let pending = Promise.resolve()
  const onError = error => { sourceError ??= error }
  source.on?.('error', onError)

  const check = () => {
    if (sourceError) throw sourceError
  }
  // A codec can still hold a read when it returns at archive EOF. Share this
  // queue with the drain, so the underlying iterator never gets concurrent next.
  const next = () => {
    const read = pending.then(async () => {
      check()
      if (done) return { done: true }
      const item = await iterator.next()
      check()
      done = !!item.done
      return item
    })
    pending = read
    void read.catch(() => {})
    return read
  }
  const input = {
    next: () => viewClosed ? Promise.resolve({ done: true }) : next(),
    return: async () => {
      viewClosed = true
      return { done: true }
    },
    [Symbol.asyncIterator] () { return this },
  }

  try {
    const result = await consume(input)
    await pending
    check()
    while (!done) await next()
    check()
    return result
  } catch (error) {
    // A failed consumer must not wait for a stalled producer to finish. The
    // caller's pipeline also tears down its streams when this callback rejects.
    try { source.destroy?.() } catch {}
    void Promise.resolve().then(() => iterator.return?.()).catch(() => {})
    throw error
  } finally {
    source.off?.('error', onError)
  }
}

module.exports = { withTarInput }
