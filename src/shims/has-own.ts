// esbuild rewrites every Object.hasOwn in the bundle to this helper (see esbuild.config.mjs).
// Object.hasOwn needs iOS 15.4; Obsidian mobile supports iOS 15.0. No global is patched.
export const hasOwnShim = (target: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);
