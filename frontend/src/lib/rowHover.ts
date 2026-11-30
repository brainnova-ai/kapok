/** Classes for a row's action button that shows only while the row (`group/row`) is
 *  hovered, the button has keyboard focus or its popup is open; always on touch screens.
 *  It keeps its space when hidden, so the row's columns don't move. */
export const showOnRowHover =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100"
