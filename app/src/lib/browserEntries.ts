// Store each item under its own key so tabs never replace an unrelated item.
export class BrowserEntries {
  private cached = new Map<string, string>();
  private readonly unsaved = new Map<string, string | null>();

  constructor(private readonly prefix: string) {}

  read(): Map<string, string> {
    const entries = new Map<string, string>();
    try {
      const storage = window.localStorage;
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key?.startsWith(this.prefix)) continue;
        const value = storage.getItem(key);
        if (value !== null) entries.set(key.slice(this.prefix.length), value);
      }
      this.cached = new Map(entries);
    } catch {
      for (const [key, value] of this.cached) entries.set(key, value);
    }
    for (const [key, value] of this.unsaved) {
      if (value === null) entries.delete(key);
      else entries.set(key, value);
    }
    return entries;
  }

  write(key: string, value: string | null): void {
    try {
      if (value === null) {
        window.localStorage.removeItem(this.prefix + key);
        this.cached.delete(key);
      } else {
        window.localStorage.setItem(this.prefix + key, value);
        this.cached.set(key, value);
      }
      this.unsaved.delete(key);
    } catch {
      this.unsaved.set(key, value);
    }
  }
}
