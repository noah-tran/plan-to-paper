// esbuild's "binary" loader turns `import bytes from "./font.ttf"` into the file's bytes.
declare module "*.ttf" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
