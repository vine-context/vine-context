// Whether this computer's graphics can run a chat model in the browser, as far as a page can
// tell before fetching one. A page can't ask how much graphics memory there is, so only what
// is certain rules a model out: no WebGPU, a software adapter, a missing feature the model's
// build needs, or less memory in the whole computer than the model needs for itself. The rest
// is learnt the hard way and remembered: a model that lost the graphics device here before
// is marked, so the person isn't sent down the same road without being told.
//
// Search by meaning and the reranker are not part of this: they run on the processor (WASM).

/** What the page could find out about the graphics adapter. */
export interface Gpu {
  /** The browser has WebGPU and gave an adapter. */
  adapter: boolean;
  /** The adapter draws in software (no graphics card behind it): far too slow for a model. */
  software: boolean;
  /** Half-precision numbers in shaders: the models offered here are built to need it. */
  f16: boolean;
  /** adapter.limits.maxComputeWorkgroupStorageSize: WebLLM refuses an adapter under 32 KiB. */
  workgroupBytes: number;
  /** The computer's memory in GB as the browser reports it (rounded down, and never above 8), where it does. */
  memoryGb?: number;
  /** What the adapter calls itself, where the browser says. */
  name?: string;
}

/**
 * The least memory a device must report for a chat model in the browser. Browsers report it in steps (0.25, 0.5,
 * 1, 2, 4, 8 GB), so this rules out phones that say 2 GB or less. Craig, 19 Dec 2026: chat is turned off, with a
 * note, where WebGPU is missing or the phone is too low spec, rather than left to struggle.
 */
const MIN_MEMORY_GB = 4;

/** What WebLLM's own device check asks for (`detectGPUDevice`, @mlc-ai/web-llm 0.2). */
const WORKGROUP_BYTES = 32 << 10;

export async function checkGpu(): Promise<Gpu> {
  const none: Gpu = { adapter: false, software: false, f16: false, workgroupBytes: 0 };
  const memoryGb = (navigator as { deviceMemory?: number }).deviceMemory;
  try {
    const adapter = await (navigator as unknown as { gpu?: { requestAdapter(): Promise<any> } }).gpu?.requestAdapter();
    if (!adapter) return { ...none, ...(memoryGb ? { memoryGb } : {}) };
    const info = adapter.info ?? {};
    const name = [info.vendor, info.architecture || info.device].filter(Boolean).join(" ");
    return {
      adapter: true,
      software: Boolean(adapter.isFallbackAdapter ?? info.isFallbackAdapter),
      f16: Boolean(adapter.features?.has?.("shader-f16")),
      workgroupBytes: Number(adapter.limits?.maxComputeWorkgroupStorageSize ?? 0),
      ...(memoryGb ? { memoryGb } : {}),
      ...(name ? { name } : {}),
    };
  } catch {
    return { ...none, ...(memoryGb ? { memoryGb } : {}) };
  }
}

export interface Fit {
  /** "no": it can't run here. "unlikely": nothing rules it out, but there is reason to doubt it. */
  state: "ok" | "unlikely" | "no";
  /** A sentence for the person, when it isn't "ok". */
  why?: string;
}

/**
 * Whether a model that needs `vramMb` of graphics memory can run on this adapter.
 * `lostAt`: when this model last lost the graphics device on this computer, if it has.
 */
export function fit(gpu: Gpu, vramMb: number, lostAt?: string): Fit {
  if (!gpu.adapter) return { state: "no", why: "It needs WebGPU, which this browser doesn't have (or has turned off)." };
  if (gpu.software) return { state: "no", why: "This browser is drawing in software, with no graphics card behind it, which is far too slow for a model." };
  if (!gpu.f16) return { state: "no", why: "This computer's graphics lack a feature the model needs (half-precision shaders)." };
  if (gpu.workgroupBytes < WORKGROUP_BYTES) return { state: "no", why: "This computer's graphics are too limited for the model." };
  // Too little memory in the whole device (a phone that reports 2 GB or less) to hold the page, its search and a chat model at once.
  if (gpu.memoryGb !== undefined && gpu.memoryGb < MIN_MEMORY_GB) return { state: "no", why: `This device has about ${gpu.memoryGb} GB of memory, too little to run a chat model alongside the page.` };
  const needGb = vramMb / 1024;
  // The whole computer has less memory than the model wants for itself, with a little over for the page.
  if (gpu.memoryGb !== undefined && gpu.memoryGb < needGb * 1.25) return { state: "no", why: `It needs about ${needGb.toFixed(1)} GB of graphics memory and this computer has about ${gpu.memoryGb} GB in all.` };
  if (lostAt) return { state: "unlikely", why: "Last time it was tried on this computer the graphics gave out. It may not fit here." };
  // Shared with everything else running: twice the model's own need is where it stops being a squeeze.
  if (gpu.memoryGb !== undefined && gpu.memoryGb < needGb * 2) return { state: "unlikely", why: `It needs about ${needGb.toFixed(1)} GB of graphics memory, which is a lot of this computer's ${gpu.memoryGb} GB. It may not fit.` };
  return { state: "ok" };
}

// ---- What happened here before --------------------------------------------

const KEY = "vine-gpu-lost";
type Lost = Record<string, string>;

const read = (): Lost => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
};

/** When this model last lost the graphics device in this browser, if it has. */
export const lostAt = (model: string): string | undefined => read()[model];

/** Remembers that this model lost the graphics device here. */
export function noteLost(model: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [model]: new Date().toISOString() }));
  } catch {
    // nowhere to keep it: it will be found out again
  }
}

/** It answered: whatever went wrong before, it runs here now. */
export function noteWorked(model: string): void {
  const all = read();
  if (!(model in all)) return;
  delete all[model];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // as above
  }
}

// ---- Telling a lost device from any other failure --------------------------

/** The chat model in the browser stopped because the graphics gave out, not because of what was asked. */
export class GpuLost extends Error {
  constructor(readonly model: string) {
    super("This computer's graphics gave out while running the chat model: usually it has run out of graphics memory. Nothing you recorded is affected. A smaller model, a model server, or the forms will work.");
    this.name = "GpuLost";
  }
}

/**
 * What WebLLM and the browser say when the device is gone: its own DeviceLostError, the browser's
 * "Device was lost" (Windows adds DXGI_ERROR_DEVICE_HUNG or _REMOVED), an out-of-memory, and
 * "Model not loaded", which is what a call gets after WebLLM has dropped a model whose device went.
 * When the device goes mid-reply, WebLLM disposes of the model under it, and the reply fails with what
 * was in hand: an object "already been disposed", a buffer "unmapped before mapping was resolved", or
 * (Chrome on Android, 4 Dec 2026) a mapAsync whose "valid external Instance reference no longer exists".
 * A phone does this to a page it puts in the background.
 */
export const isGpuLoss = (e: unknown): boolean => {
  const said = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? String(e)}`;
  return /DeviceLostError|device (was |is |has been )?lost|GPUDeviceLostInfo|DXGI_ERROR_DEVICE|out of memory|OOM\b|Model not loaded before|has already been disposed|unmapped before mapping was resolved|external Instance reference no longer exists/i.test(said);
};

/** WebLLM's errors for an adapter that can't run the model at all, said plainly. */
export function plainly(e: unknown): Error {
  const name = (e as Error)?.name ?? "";
  if (name === "ShaderF16SupportError") return new Error("This computer's graphics lack a feature the chat model needs (half-precision shaders). Choose a model server, or use the forms.");
  if (name === "WebGPUNotAvailableError" || name === "WebGPUNotFoundError") return new Error("This browser has no WebGPU, which a model in the browser needs. Choose another way to chat, or use the forms.");
  return e instanceof Error ? e : new Error(String(e));
}
