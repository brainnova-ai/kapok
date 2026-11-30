import { useSyncExternalStore } from "react"

// Per browser, like the appearance (lib/appearance.ts): whether the sidebar's project list
// is open or folded away, and which customers in it show their projects (none at first).
const STORAGE_KEY = "kapok.sidebar-projects"

type State = { open: boolean; customers: readonly string[] }

function read(): State {
  try {
    const stored: { open?: unknown; customers?: unknown } = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    )
    return {
      open: typeof stored.open === "boolean" ? stored.open : true,
      customers: Array.isArray(stored.customers)
        ? stored.customers.filter((id) => typeof id === "string")
        : [],
    }
  } catch {
    return { open: true, customers: [] }
  }
}

let current = read()
const listeners = new Set<() => void>()

function save(next: State) {
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this tab only.
  }
  for (const listener of listeners) listener()
}

export function setProjectsOpen(open: boolean) {
  if (open !== current.open) save({ ...current, open })
}

export function setCustomerOpen(customerId: string, open: boolean) {
  if (current.customers.includes(customerId) === open) return
  save({
    ...current,
    customers: open
      ? [...current.customers, customerId]
      : current.customers.filter((id) => id !== customerId),
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useProjectsOpen(): boolean {
  return useSyncExternalStore(subscribe, () => current.open)
}

export function useCustomerOpen(customerId: string): boolean {
  return useSyncExternalStore(subscribe, () =>
    current.customers.includes(customerId),
  )
}

/** The sidebar's order: by name, so entries never move while you click through them. */
export function sortByName<T extends { name: string }>(projects: T[]): T[] {
  return [...projects].sort((a, b) =>
    a.name.localeCompare(b.name, "de", { sensitivity: "base" }),
  )
}

/** A group's customer: its name, and its logo when it has one. */
type GroupCustomer = { id: string; name: string; logo_url?: string | null }

export type CustomerGroup<T> = {
  customer: GroupCustomer
  projects: T[]
}

/** Projects under their customers, both by name ("Kunde → Projekt 1, Projekt 2"). Projects
 *  without a customer (templates) are left out. */
export function groupByCustomer<
  T extends { name: string; customer: GroupCustomer | null },
>(projects: T[]): CustomerGroup<T>[] {
  const groups = new Map<string, CustomerGroup<T>>()
  for (const project of sortByName(projects)) {
    if (!project.customer) continue
    const group = groups.get(project.customer.id)
    if (group) group.projects.push(project)
    else
      groups.set(project.customer.id, {
        customer: project.customer,
        projects: [project],
      })
  }
  return [...groups.values()].sort((a, b) =>
    a.customer.name.localeCompare(b.customer.name, "de", {
      sensitivity: "base",
    }),
  )
}
