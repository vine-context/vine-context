// platform/persist.ts across page loads, with the browser's stores faked: OPFS
// (two slot files behind sync access handles) and IndexedDB (the spare copy).
// Each "load" is a fresh import of fs.ts and persist.ts, as a reload gives the
// worker; the stores outlive it, as the browser's do.
//
// The OPFS fake can lose its files the way Claude's pane did (README, Known
// problems): the files go, and a handle to one, old or newly opened, answers a
// write with 4294967292 (-4, "not found") instead of throwing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class Opfs {
  files = new Map<string, Uint8Array>();
  /** Lost: every file gone, and every write (to any handle, old or new) fails as Chromium's did. */
  lost = false;
  /** Locks, by name: a second handle on a file is refused, as in a browser. */
  held = new Set<string>();
  root = {
    getFileHandle: async (name: string, o?: { create?: boolean }) => {
      if (!this.files.has(name)) {
        if (!o?.create) throw Object.assign(new Error("not found"), { name: "NotFoundError" });
        if (!this.lost) this.files.set(name, new Uint8Array());
      }
      return { createSyncAccessHandle: async () => this.handle(name) };
    },
  };
  lose() {
    this.lost = true;
    this.files.clear();
  }
  heal() {
    this.lost = false;
  }
  handle(name: string) {
    if (this.held.has(name)) throw Object.assign(new Error("in use"), { name: "NoModificationAllowedError" });
    this.held.add(name);
    let open = true;
    // A handle opened while the files were lost stays broken: its file was never made.
    const broken = this.lost;
    const file = () => this.files.get(name) ?? new Uint8Array();
    const gone = () => broken || this.lost || !this.files.has(name);
    return {
      getSize: () => file().length,
      read: (b: Uint8Array, o: { at: number }) => {
        const f = file().subarray(o.at, o.at + b.length);
        b.set(f);
        return f.length;
      },
      write: (b: Uint8Array, o: { at: number }) => {
        if (!open) throw new Error("closed");
        if (gone()) return 4294967292;
        const f = file();
        const next = new Uint8Array(Math.max(f.length, o.at + b.length));
        next.set(f);
        next.set(b, o.at);
        this.files.set(name, next);
        return b.length;
      },
      truncate: (n: number) => {
        if (!gone()) this.files.set(name, file().slice(0, n));
      },
      flush: () => undefined,
      close: () => {
        if (open) this.held.delete(name);
        open = false;
      },
    };
  }
}

/** Just enough IndexedDB for persist.ts: one database, one object store, get and put. */
function fakeIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const later = (f: () => void) => setTimeout(f, 0);
  return {
    open(name: string) {
      const req: any = {};
      later(() => {
        const fresh = !stores.has(name);
        if (fresh) stores.set(name, new Map());
        const data = stores.get(name)!;
        req.result = {
          createObjectStore: () => undefined,
          close: () => undefined,
          transaction() {
            const tx: any = {
              objectStore: () => ({
                get(key: string) {
                  const r: any = {};
                  later(() => {
                    r.result = structuredClone(data.get(key));
                    r.onsuccess?.();
                  });
                  return r;
                },
                put(value: unknown, key: string) {
                  data.set(key, structuredClone(value));
                  later(() => tx.oncomplete?.());
                },
              }),
            };
            return tx;
          },
        };
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

let opfs: Opfs;

beforeEach(() => {
  opfs = new Opfs();
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => opfs.root } });
  vi.stubGlobal("indexedDB", fakeIndexedDb());
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FOLDER = "/data";
const FILE = `${FOLDER}/log.jsonl`;

/** A page load: a fresh worker's fs and persist, over the same browser stores. */
async function load() {
  // What the last load held is let go, as when its worker ends.
  opfs.held.clear();
  vi.resetModules();
  const fs = await import("./platform/fs.js");
  const persist = await import("./platform/persist.js");
  const result = await persist.persist("vine-test", FOLDER);
  await settle();
  return { fs, persist, result, read: () => (fs.existsSync(FILE) ? String(fs.readFileSync(FILE, "utf8")) : undefined) };
}
/** Long enough for a change's save (50 ms after it) and its copy to be written. */
const settle = () => new Promise((r) => setTimeout(r, 120));

async function change(page: Awaited<ReturnType<typeof load>>, text: string) {
  page.fs.mkdirSync(FOLDER, { recursive: true });
  page.fs.writeFileSync(FILE, text);
  await settle();
}

describe("saved files across page loads", () => {
  it("keeps the latest change across reloads", async () => {
    let page = await load();
    await change(page, "one");
    page = await load();
    expect(page.read()).toBe("one");
    await change(page, "two");
    page = await load();
    expect(page.read()).toBe("two");
    expect(page.result.from_copy).toBe(false);
  });

  it("keeps the latest change when the slot files go missing and stay unwritable (the 4320 profile)", async () => {
    let page = await load();
    await change(page, "before the loss");
    // The browser loses the files under the open page; from then on no slot write works.
    opfs.lose();
    await change(page, "after the loss");

    page = await load();
    expect(page.result.from_copy).toBe(true);
    expect(page.read()).toBe("after the loss");

    // Every load after that: put back from the copy, with the change made since, not the old copy.
    for (const text of ["second load", "third load"]) {
      await change(page, text);
      page = await load();
      expect(page.result.from_copy).toBe(true);
      expect(page.read()).toBe(text);
    }
  });

  it("goes back to the slots once they can be written again, with nothing lost", async () => {
    let page = await load();
    await change(page, "one");
    opfs.lose();
    await change(page, "two");
    opfs.heal();
    // The next save opens the files again and writes them.
    await change(page, "three");
    page = await load();
    expect(page.result.from_copy).toBe(false);
    expect(page.read()).toBe("three");
  });

  it("opens the slot files again when its handles are to files that went missing", async () => {
    let page = await load();
    await change(page, "one");
    // Gone, then the store works again: the old handles still fail, newly opened ones don't.
    opfs.lose();
    opfs.heal();
    await change(page, "two");
    expect(opfs.files.size).toBeGreaterThan(0);
    page = await load();
    expect(page.result.from_copy).toBe(false);
    expect(page.read()).toBe("two");
  });

  it("saveEverywhere still reports a save that no slot took", async () => {
    const page = await load();
    await change(page, "one");
    opfs.lose();
    await expect(page.persist.saveEverywhere()).rejects.toThrow(/couldn't save/);
  });
});

describe("why a profile's files couldn't be opened", () => {
  it("says another tab has them only for the error a held file gives", async () => {
    const { cannotOpen, InUse } = await import("./platform/persist.js");
    const e = cannotOpen(Object.assign(new Error("in use"), { name: "NoModificationAllowedError" }));
    expect(e).toBeInstanceOf(InUse);
    expect(e.message).toContain("already open in another tab");
  });

  it("says the window keeps no files for anything else, as a private window gives", async () => {
    const { cannotOpen, NoStorage } = await import("./platform/persist.js");
    // What WebKit answers in a window that keeps nothing.
    const e = cannotOpen(Object.assign(new Error("The operation failed for an unknown transient reason"), { name: "UnknownError" }));
    expect(e).toBeInstanceOf(NoStorage);
    expect(e.message).toContain("private window");
    expect(e.message).not.toContain("another tab");
  });
});
