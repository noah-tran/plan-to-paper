// What png-js (PDFKit's PNG decoder) gets when it imports "fflate" (scripts/esbuild-options.mjs routes it here).
// png-js's browser build inflates with fflate's async `unzlib`, which runs in a Web Worker made from a Blob URL; that
// path would be the only worker code in main.js. The plugin draws no images, so a PNG never comes through; if one ever
// does, it is inflated synchronously here, and the callback still runs after the call returns, as fflate's does.
import { unzlibSync } from "fflate";

export { unzlibSync };

type Done = (error: Error | null, data: Uint8Array | null) => void;

export function unzlib(data: Uint8Array, done: Done): () => void;
export function unzlib(data: Uint8Array, options: object, done: Done): () => void;
export function unzlib(data: Uint8Array, optionsOrDone: object | Done, maybeDone?: Done): () => void {
  const done = (typeof optionsOrDone === "function" ? optionsOrDone : maybeDone) as Done;
  void Promise.resolve().then(() => {
    let inflated: Uint8Array;
    try {
      inflated = unzlibSync(data);
    } catch (error) {
      done(error instanceof Error ? error : new Error(String(error)), null);
      return;
    }
    done(null, inflated);
  });
  // fflate returns a function that terminates the worker; there is none to stop.
  return () => undefined;
}
