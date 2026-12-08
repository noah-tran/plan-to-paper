// The yield of a long run: `yieldNow()` resolves in a later task, so that rendering and input get a turn.
// A MessageChannel when the runtime has one (Electron, and the WebViews of iOS and Android): messages are tasks and are not timers,
// so they are not clamped to 4 ms after five nested levels, not coarse on Windows (about 11 ms each) and not throttled in a hidden
// window. Without a MessageChannel (the plain context of the bundle smoke test) it is `window.setTimeout(resolve, 0)`.
// No Obsidian and no Node API: the globals are looked up at the call, so a runtime that lacks one just takes the other path.

export interface Yield {
  /** Resolves in a later task. */
  yieldNow(): Promise<void>;
  /**
   * Ends the run: closes the channel (an open port keeps some runtimes alive) and lets every yield that is still waiting go. A yield
   * asked for after `close` uses `window.setTimeout`, so nothing hangs.
   */
  close(): void;
}

/** One yield for one run. Call `close()` when the run ends, however it ends. */
export function createYield(): Yield {
  const waiting: (() => void)[] = [];
  let channel: MessageChannel | undefined;
  let closed = false;

  const viaTimeout = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));
  const open = (): MessageChannel | undefined => {
    if (channel !== undefined) return channel;
    if (typeof MessageChannel === "undefined") return undefined;
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
    return channel;
  };

  return {
    yieldNow() {
      const port = closed ? undefined : open();
      if (port === undefined) return viaTimeout();
      return new Promise((resolve) => {
        waiting.push(resolve);
        port.port2.postMessage(0);
      });
    },
    close() {
      closed = true;
      if (channel !== undefined) {
        channel.port1.close();
        channel.port2.close();
        channel = undefined;
      }
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}
