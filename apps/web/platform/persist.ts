// Keeps the in-memory files (fs.ts) across reloads: every file under a folder,
// written to OPFS a moment after any of them changes. The files are small (a
// change log is a few hundred bytes per change), so writing them all is
// simpler and safer than tracking each.
//
// There are two slots, written in turn. A tab can be closed in the middle of
// a write, which would leave one slot cut short: the other still holds the
// save before it, and the newest slot that reads whole is the one used. The
// identity lives here, so losing it would lose who this browser is.
//
// The sync access handles are exclusive: a second tab on the same profile
// can't open them, which is also what stops two tabs writing one store.
//
// A third copy goes to IndexedDB. On 1 Dec 2026 both slot files were found
// missing three times, under a page that still held them open, with the cause
// not found (see README.md). IndexedDB is a different store in the browser.
// The copy is written at every save, also when the slots can't be, and used
// when it is newer than both: once the slot files are gone, the handles to
// them take no more writes, and the copy is then the only save that is kept.
import { onChange, seed, snapshot } from "./fs.js";

interface SyncHandle {
  getSize(): number;
  read(b: Uint8Array, o: { at: number }): number;
  write(b: Uint8Array, o: { at: number }): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
}
interface Saved {
  seq: number;
  files: Record<string, string>;
}

export class InUse extends Error {}
/** The browser won't keep files for this page at all, as in a private window. */
export class NoStorage extends Error {}

/** Why a profile's files couldn't be opened: another tab holds them, or the browser keeps none here. */
export function cannotOpen(e: unknown): Error {
  const { name, message } = e as { name?: string; message?: string };
  const detail = message ? ` (${message})` : "";
  // The one error a browser gives for a file another tab holds open.
  if (name === "NoModificationAllowedError") return new InUse(`This browser profile is already open in another tab${detail}.`);
  return new NoStorage(
    `This browser window can't keep Vine's graph on this computer, which is usual in a private window. Open the page in an ordinary window${detail}.`,
  );
}

const DB = "vine-saved";
const idb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("profiles");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
/** The copy kept in IndexedDB, if there is one and it can be read. */
async function readCopy(name: string): Promise<Saved | undefined> {
  try {
    const db = await idb();
    const saved = await new Promise<Saved | undefined>((resolve, reject) => {
      const r = db.transaction("profiles").objectStore("profiles").get(name);
      r.onsuccess = () => resolve(r.result as Saved | undefined);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return saved && Number.isSafeInteger(saved.seq) && saved.files && typeof saved.files === "object" ? saved : undefined;
  } catch {
    return undefined;
  }
}
/** Writes the copy. It never fails a save: a copy that can't be written leaves the slots as the save. Resolves once it is written, or couldn't be. */
function writeCopy(name: string, saved: Saved): Promise<void> {
  return idb()
    .then(
      (db) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction("profiles", "readwrite");
          tx.objectStore("profiles").put(saved, name);
          tx.oncomplete = tx.onerror = tx.onabort = () => (db.close(), resolve());
        }),
    )
    .catch(() => undefined);
}
/** Set by persist: writes what is in memory now over every saved copy. */
let everywhere: (() => Promise<void>) | undefined;
/**
 * Saves now, over both slots and the copy. An ordinary save leaves the save before it in the other
 * slot, which is right for a tab closed mid-write and wrong for something deleted: the slot that
 * was not written would still hold it (a deleted context's history and its group's secret).
 */
export const saveEverywhere = (): Promise<void> => everywhere?.() ?? Promise.resolve();
const MAX = 512 * 1024 * 1024;

function read(h: SyncHandle): Saved | undefined {
  try {
    const size = h.getSize();
    // A slot that was never written, was cut short, or that the browser can't size, holds nothing usable.
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX) return undefined;
    const raw = new Uint8Array(size);
    h.read(raw, { at: 0 });
    const saved = JSON.parse(new TextDecoder().decode(raw)) as Saved;
    return Number.isSafeInteger(saved.seq) && saved.files && typeof saved.files === "object" ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a profile's two slot files for this worker alone. */
async function openSlots(name: string): Promise<SyncHandle[]> {
  const root = await navigator.storage.getDirectory();
  const slots: SyncHandle[] = [];
  try {
    for (const slot of ["a", "b"]) {
      const file = await root.getFileHandle(`${name}.${slot}.json`, { create: true });
      slots.push(await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle());
    }
  } catch (e) {
    for (const h of slots) h.close();
    throw e;
  }
  return slots;
}

/** Writes all of `raw` over a slot, or throws. */
function writeSlot(h: SyncHandle, raw: Uint8Array): void {
  h.truncate(0);
  // A handle whose file the browser has lost answers with an error code read as a size (4294967292
  // is -4, "not found"), not an exception: anything but the whole length is a failed write.
  const written = h.write(raw, { at: 0 });
  h.flush();
  if (written !== raw.length) throw new Error(`${written} of ${raw.length} bytes were written`);
}

/** Loads what an earlier visit saved under `folder`, and saves it again whenever it changes. */
export async function persist(name: string, folder: string): Promise<{ files: number; slots_readable: number; from_copy: boolean }> {
  let slots: SyncHandle[];
  try {
    slots = await openSlots(name);
  } catch (e) {
    throw cannotOpen(e);
  }

  const found = slots.map(read);
  const readable = found.filter(Boolean).length;
  // The newer of the two; the next save goes over the other.
  let latest = found[0] && (!found[1] || found[0].seq >= found[1].seq) ? 0 : found[1] ? 1 : -1;
  // The copy in IndexedDB is read every time, and used when it is newer than both slots. Its seq
  // goes up with every save, also one the slots couldn't take, so it is newer exactly when the
  // slots missed the latest saves (they went missing, or their writes failed) and it did not.
  const copy = await readCopy(name);
  const fromCopy = Boolean(copy && (latest < 0 || copy.seq > found[latest]!.seq));
  if (fromCopy) latest = -1;
  let seq = fromCopy ? copy!.seq : latest < 0 ? 0 : found[latest]!.seq;
  const saved = fromCopy ? copy!.files : latest < 0 ? {} : found[latest]!.files;
  seed(saved, "base64");

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Writes one slot; if that fails, opens the slot files again and tries once more. */
  const toSlot = async (raw: Uint8Array): Promise<void> => {
    const target = latest === 0 ? 1 : 0;
    try {
      writeSlot(slots[target]!, raw);
    } catch (first) {
      // The handles may be to files the browser has since lost (seen in Claude's pane): files opened
      // again are new ones. Still held, the old handles would keep the new files locked.
      for (const h of slots) {
        try {
          h.close();
        } catch {
          // already gone
        }
      }
      try {
        slots = await openSlots(name);
      } catch (e) {
        throw new Error(`${(first as Error).message}, and the files couldn't be opened again (${(e as Error).message})`);
      }
      writeSlot(slots[target]!, raw);
    }
    // The other slot was the only good copy until this one was whole. So this becomes the latest
    // only once every byte is written: a write cut short (a full disk, a spent allowance) would
    // otherwise send the next save over the good copy, and leave neither readable.
    latest = target;
  };
  // One save at a time: a save waits for the one before it, so the slots take turns in order.
  let queue: Promise<unknown> = Promise.resolve();
  /** Saves now. Resolves true once a slot holds it, false if none could; the copy is written either way. */
  const save = (): Promise<boolean> => {
    clearTimeout(timer);
    timer = undefined;
    const state: Saved = { seq: ++seq, files: snapshot(folder) };
    const raw = new TextEncoder().encode(JSON.stringify(state));
    const done = queue.then(async () => {
      let ok = true;
      try {
        await toSlot(raw);
      } catch (e) {
        ok = false;
        console.warn(`vine: couldn't save to this browser's files (${(e as Error).message}). The spare copy has it, and the files are tried again at the next change.`);
      }
      // Written whatever the slots did. Written only after a slot took the save (as it was until
      // 3 Dec 2026), the copy stopped at the last save before the slot files went missing: every
      // load after that put back the same old copy, and lost what had changed since.
      await writeCopy(name, state);
      return ok;
    });
    queue = done;
    return done;
  };
  everywhere = async () => {
    for (let i = 0; i < slots.length; i++) {
      if (!(await save())) throw new Error("This browser couldn't save, so an earlier save may still hold what was removed. Try again.");
    }
  };
  onChange((path) => {
    if (path.startsWith(folder) && !timer) timer = setTimeout(() => void save(), 50);
  });
  // What was restored from the copy goes back into a slot at once, not at the next change.
  if (fromCopy) void save();
  return { files: Object.keys(saved).length, slots_readable: readable, from_copy: fromCopy };
}
