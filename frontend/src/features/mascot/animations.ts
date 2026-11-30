/* Ready-made CSS `animation` values for Fauli. The keyframes (fauli-*) live in index.css.
   All of them stop under prefers-reduced-motion, but only on elements with the
   `fauliMotion` class (the Sloth has it already); put it on any wrapper you animate. */

/** Class that switches Fauli's animations off under prefers-reduced-motion. */
export const fauliMotion = "fauli-motion"

// The --ease-flow / --ease-out theme curves, spelled out: Tailwind only emits theme
// variables that CSS uses, and these are applied from inline styles.
const easeFlow = "cubic-bezier(0.22, 0.61, 0.36, 1)"
const easeOut = "cubic-bezier(0.16, 1, 0.3, 1)"

export const fauliAnimations = {
  /** For `altAnimation` with a blink frame (e.g. sit + blink): eyes close briefly. */
  blink3s: "fauli-blink 3s linear infinite",
  blink4s: "fauli-blink 4s linear infinite",
  blink5s: "fauli-blink 5s linear infinite",
  /** Two-frame loop (e.g. vine + vine2, wave + wave2): `baseAnimation` and `altAnimation`. */
  swap: {
    base: "fauli-swap-a 1.6s linear infinite",
    alt: "fauli-swap-b 1.6s linear infinite",
  },
  /** A "z" rising from a sleeping Fauli; stagger three with 0, 1.5 and 3 s. */
  z: (delaySeconds = 0) => `fauli-z 4.5s ${easeFlow} ${delaySeconds}s infinite`,
  /** Climbs up into a container from below (overflow hidden), stays, and back. */
  rise: `fauli-rise 6s ${easeFlow} infinite alternate`,
  /** Peeks up from below an edge (overflow hidden) now and then. */
  peek: `fauli-peek 7s ${easeFlow} infinite`,
  /** Drops in on a vine from 360px above, hangs, and goes back up (once). */
  drop: `fauli-drop 4.6s ${easeFlow} both`,
  /** Speech bubble timed to `drop`. */
  bubble: `fauli-bubble 4.6s ${easeFlow} both`,
  /** A toast sliding in and out (once). */
  toast: `fauli-toast 5.2s ${easeFlow} both`,
  /** A falling leaf (760px); vary duration and delay per leaf. */
  leaf: (durationSeconds: number, delaySeconds = 0) =>
    `fauli-leaf ${durationSeconds}s ${easeFlow} ${delaySeconds}s both`,
  /** Crawls 170px to the right and back. */
  crawl: "fauli-crawl 9s linear infinite alternate",
  /** A check mark popping in. */
  tick: `fauli-tick 260ms ${easeOut} both`,
  /** Slow breathing (3px up and down). */
  breathe: `fauli-breathe 4s ${easeFlow} infinite`,
  /** Gentle sway, e.g. while hanging. */
  sway: `fauli-sway 4s ${easeFlow} infinite`,
} as const
