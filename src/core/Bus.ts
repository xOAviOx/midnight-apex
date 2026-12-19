type Handler = (payload: any) => void;

/** Synchronous pub/sub. Handler exceptions are swallowed and logged. */
export class Bus {
  private readonly handlers = new Map<string, Set<Handler>>();

  on<T>(name: string, fn: (payload: T) => void): () => void {
    let set = this.handlers.get(name);
    if (!set) { set = new Set(); this.handlers.set(name, set); }
    set.add(fn as Handler);
    return () => { set!.delete(fn as Handler); };
  }

  emit<T>(name: string, payload?: T): void {
    const set = this.handlers.get(name);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch (e) { console.error(`[bus] ${name}`, e); }
    }
  }

  dispose(): void { this.handlers.clear(); }
}
