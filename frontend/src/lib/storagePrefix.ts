// Settings kept in the browser used to start with "brainnova-pm."; they now start with
// "kapok.". Copies each old value over once (a newer value under the new key wins) and
// removes the old key, so nobody loses their sorting, language or appearance.
// TODO: remove once every browser has loaded a build with this (early 2027).
const OLD_PREFIX = "brainnova-pm."
const NEW_PREFIX = "kapok."

export function renameStoredKeys(storage: Storage = localStorage): void {
  try {
    const oldKeys: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key?.startsWith(OLD_PREFIX)) oldKeys.push(key)
    }
    for (const key of oldKeys) {
      const newKey = NEW_PREFIX + key.slice(OLD_PREFIX.length)
      const value = storage.getItem(key)
      if (value !== null && storage.getItem(newKey) === null)
        storage.setItem(newKey, value)
      storage.removeItem(key)
    }
  } catch {
    // Storage may be unavailable (private mode); then there's nothing to carry over.
  }
}
