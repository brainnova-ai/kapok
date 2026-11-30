/** The first name, for a personal greeting ("Mia Muster" → "Mia"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ""
}
