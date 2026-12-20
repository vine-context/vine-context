// The chat model dialog lists a server's models, but not from a hosted service before a key is typed.
import { describe, expect, it } from "vitest";
import { askForModels } from "./app/ChatModel.js";

describe("askForModels", () => {
  it("doesn't ask a hosted service before there is a key", () => {
    expect(askForModels("https://api.openai.com/v1", "")).toBe(false);
    expect(askForModels("https://openrouter.ai/api/v1", "  ")).toBe(false);
  });

  it("asks once a key is typed", () => {
    expect(askForModels("https://api.openai.com/v1", "sk-test")).toBe(true);
  });

  it("asks a server on this computer or the local network without a key", () => {
    for (const a of ["http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:8080/v1", "http://192.168.1.20:11434/v1", "http://10.0.0.5:1234/v1", "http://172.16.3.4:1234/v1", "http://desk.local:1234/v1"])
      expect(askForModels(a, ""), a).toBe(true);
    expect(askForModels("http://8.8.8.8:1234/v1", "")).toBe(false);
  });
});
