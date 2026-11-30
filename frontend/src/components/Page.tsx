import { cn } from "cn"

/** Page container: the same width on every page, so switching pages doesn't jump. */
export function Page({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      className={cn(
        "mx-auto flex w-full max-w-6xl flex-col gap-6 p-6",
        className,
      )}
      {...props}
    />
  )
}
