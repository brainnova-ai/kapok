/** Keeps the comment box pinned to the bottom of the screen while the messages
 *  above it scroll. Reaches into the page's bottom padding, so the gap below the
 *  box is the same whether it is pinned or at the end of the page. */
export function ComposerDock({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background sticky bottom-0 z-10 -mb-6 pt-3 pb-6">
      {children}
    </div>
  )
}
