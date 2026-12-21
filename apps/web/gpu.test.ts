// Which chat models a computer's graphics can run, and telling a lost device from any other failure.
import { describe, expect, it } from "vitest";
import { fit, GpuLost, isGpuLoss, plainly, type Gpu } from "./models/gpu.js";
import { LOCAL_MODELS, webllm, type Engine } from "./models/provider.js";

const good: Gpu = { adapter: true, software: false, f16: true, workgroupBytes: 32 << 10, memoryGb: 8 };
const [small, large] = LOCAL_MODELS;

describe("fit", () => {
  it("lets both models run on ordinary graphics with 8 GB or more", () => {
    expect(fit(good, small.vramMb).state).toBe("ok");
    expect(fit(good, large.vramMb).state).toBe("ok");
    // A browser that doesn't say how much memory there is isn't held against the model.
    expect(fit({ ...good, memoryGb: undefined }, large.vramMb).state).toBe("ok");
  });

  it("rules a model out where it is certain it can't run", () => {
    expect(fit({ ...good, adapter: false }, small.vramMb)).toMatchObject({ state: "no", why: expect.stringContaining("WebGPU") });
    expect(fit({ ...good, software: true }, small.vramMb).state).toBe("no");
    expect(fit({ ...good, f16: false }, small.vramMb)).toMatchObject({ state: "no", why: expect.stringContaining("half-precision") });
    expect(fit({ ...good, workgroupBytes: 16 << 10 }, small.vramMb).state).toBe("no");
    // 2 GB or less in the whole device: too little for the page, its search and any chat model.
    expect(fit({ ...good, memoryGb: 1 }, small.vramMb)).toMatchObject({ state: "no", why: expect.stringContaining("1 GB of memory") });
    expect(fit({ ...good, memoryGb: 2 }, large.vramMb).state).toBe("no");
    const smol = LOCAL_MODELS.find((m) => m.id.startsWith("SmolLM2"))!;
    expect(fit({ ...good, memoryGb: 2 }, smol.vramMb).state).toBe("no");
    expect(fit({ ...good, memoryGb: 4 }, smol.vramMb).state).toBe("ok");
  });

  it("doubts a model that would take most of the computer's memory, without ruling it out", () => {
    expect(fit({ ...good, memoryGb: 4 }, small.vramMb).state).toBe("ok");
    expect(fit({ ...good, memoryGb: 4 }, large.vramMb)).toMatchObject({ state: "unlikely", why: expect.stringContaining("2.2 GB") });
  });

  it("doubts a model that lost the graphics device here before", () => {
    expect(fit(good, small.vramMb, "2026-12-03T00:00:00Z")).toMatchObject({ state: "unlikely", why: expect.stringContaining("Last time") });
    // What is certain still comes first.
    expect(fit({ ...good, f16: false }, small.vramMb, "2026-12-03T00:00:00Z").state).toBe("no");
  });
});

describe("isGpuLoss", () => {
  it("knows what WebLLM and the browser say when the device is gone", () => {
    for (const said of [
      "Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called MLCEngine.reload(model) to load the model before initiating APIs",
      "The WebGPU device was lost while loading the model. This issue often occurs due to running out of memory (OOM).",
      "Device was lost. This can happen due to insufficient memory or other GPU constraints. Detailed error: [object GPUDeviceLostInfo]",
      "ID3D12Device::GetDeviceRemovedReason failed with DXGI_ERROR_DEVICE_HUNG (0x887A0006)",
      // What a reply gets when the device goes under it, as on a phone that put the page in the background.
      "The current Object has already been disposed",
      "Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was unmapped before mapping was resolved.",
      // Chrome on Android, on the second message of a chat.
      "Failed to execute 'mapAsync' on 'GPUBuffer': A valid external Instance reference no longer exists.",
    ])
      expect(isGpuLoss(new Error(said))).toBe(true);
    expect(isGpuLoss(Object.assign(new Error("gone"), { name: "DeviceLostError" }))).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isGpuLoss(new Error("http://localhost:11434/v1/chat/completions answered 404"))).toBe(false);
    expect(isGpuLoss(new Error("Unexpected token in JSON"))).toBe(false);
  });

  it("says what happened in words that don't name the library", () => {
    const e = new GpuLost(small.id);
    expect(e.message).not.toMatch(/MLCEngine|reload\(/);
    expect(e.message).toMatch(/smaller model, a model server, or the forms/);
    expect(plainly(Object.assign(new Error("launch Chrome Canary"), { name: "ShaderF16SupportError" })).message).not.toMatch(/Canary/);
  });
});

describe("webllm", () => {
  const ask = { system: "s", user: "Im going to go for a walk" };
  /** An engine that answers, or fails with what WebLLM says once its device has gone. */
  const engine = (says: string | Error): Engine & { unloaded: number } => {
    const e = {
      unloaded: 0,
      chat: { completions: { create: async () => (says instanceof Error ? Promise.reject(says) : { choices: [{ message: { content: says } }] }) } },
      unload: async () => void e.unloaded++,
    };
    return e;
  };
  const disposed = new Error("The current Object has already been disposed");

  it("loads the model again and asks once more when the device went, as a phone's does in the background", async () => {
    const dead = engine(disposed);
    const engines = [dead, engine("Enjoy the walk.")];
    let made = 0;
    const p = webllm(small.id, async () => engines[made++]!);
    await p.prepare();
    expect(await p.complete(ask)).toBe("Enjoy the walk.");
    expect(made).toBe(2);
    expect(dead.unloaded).toBe(1);
  });

  it("says the graphics gave out when the device goes again", async () => {
    let made = 0;
    const p = webllm(small.id, async () => (made++, engine(new Error("Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was unmapped before mapping was resolved."))));
    await expect(p.complete(ask)).rejects.toBeInstanceOf(GpuLost);
    expect(made).toBe(2);
  });

  it("loads one copy of the model however many ask for it at once", async () => {
    let made = 0;
    const p = webllm(small.id, async () => (made++, await new Promise((r) => setTimeout(r, 5)), engine("ok")));
    await Promise.all([p.prepare(), p.prepare(), p.complete(ask)]);
    expect(made).toBe(1);
  });

  it("doesn't load the model again for a failure that isn't the device", async () => {
    let made = 0;
    const p = webllm(small.id, async () => (made++, engine(new Error("Unexpected token in JSON"))));
    await expect(p.complete(ask)).rejects.toThrow("Unexpected token");
    expect(made).toBe(1);
  });
});
