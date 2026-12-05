// The list of models a server says it has, which the chat model's Model field suggests.
import { afterEach, describe, expect, it, vi } from "vitest";
import { listModels } from "./models/provider.js";

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("listModels", () => {
  it("asks <address>/models with the key, and keeps only chat models, sorted, with their names", async () => {
    const fetch = answer(200, {
      data: [
        { id: "qwen3:8b" },
        { id: "openai/gpt-5.4-mini", name: "OpenAI: GPT-5.4 Mini" },
        { id: "text-embedding-3-small" },
        { id: "openai/gpt-5-image", name: "OpenAI: GPT-5 Image" },
        { id: "whisper-1" },
        { id: "same", name: "same" },
        { name: "no id" },
      ],
    });
    vi.stubGlobal("fetch", fetch);
    const models = await listModels({ baseUrl: " https://example.test/v1/ ", apiKey: "k" });
    expect(fetch).toHaveBeenCalledWith("https://example.test/v1/models", expect.objectContaining({ headers: { authorization: "Bearer k" } }));
    expect(models).toEqual([{ id: "openai/gpt-5.4-mini", name: "OpenAI: GPT-5.4 Mini" }, { id: "qwen3:8b" }, { id: "same" }]);
  });

  it("sends no key when there is none, and throws with the status a server refuses with", async () => {
    const fetch = answer(401, { error: "no key" });
    vi.stubGlobal("fetch", fetch);
    await expect(listModels({ baseUrl: "https://api.openai.com/v1" })).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledWith("https://api.openai.com/v1/models", expect.objectContaining({ headers: {} }));
  });
});
