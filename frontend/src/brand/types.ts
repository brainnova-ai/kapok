/** Who an installation looks like: the app's name, and the organization's wordmark if it
 *  has one. The build picks the brand folder (`BRAND`, vite.config.ts): `src/brand/` is
 *  kapok's own, `brands/<name>/` an organization's (same files, plus its logos and its
 *  `public/` folder with favicon and email wordmark). */
export interface Brand {
  /** The app's name: the browser tab (brand.json, index.html), alt texts, PDF creator. */
  name: string
  /** Who runs this installation: the author of its PDF reports; null for none. */
  organization: string | null
  /** The organization's wordmark: before "kapok" in the sidebar, alone on the sign-in
   *  page, in the PDF report. Null shows Fauli and the name instead. */
  wordmark: {
    onLight: string
    onDark: string
    /** The light SVG's source, for the PDF (loaded only when a report is made). */
    loadSvg: () => Promise<string>
  } | null
}
