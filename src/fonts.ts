// The bundled font: Atkinson Hyperlegible Next, SIL Open Font License 1.1 (assets/fonts/OFL.txt).
import bold from "../assets/fonts/AtkinsonHyperlegibleNext-Bold.ttf";
import regular from "../assets/fonts/AtkinsonHyperlegibleNext-Regular.ttf";
import type { PdfFonts } from "./pdf/writer";

/** Font keys the plugin draws with. */
export const FONT_FILES: PdfFonts = { regular, bold };
