// Bundle-time replacement for the "fontkit" entry (see esbuild.config.mjs): TrueType/OpenType parser
// and the default shaper only. No WOFF/WOFF2, font collections or complex-script shapers.
import { create, registerFormat } from "fontkit/core";
import { TTFFont } from "fontkit/formats/TTFFont";

registerFormat(TTFFont);

export { create };
