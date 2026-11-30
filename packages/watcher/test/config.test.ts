import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultAgentKeyPath, loadConfig } from "../src/config.js";

function tmpDataDir(withUnified: boolean): string {
  const dir = mkdtempSync(path.join(tmpdir(), "clawback-config-test-"));
  mkdirSync(path.join(dir, "keys"), { recursive: true });
  writeFileSync(path.join(dir, "keys", "agent.json"), "{}");
  if (withUnified) writeFileSync(path.join(dir, "keys", "agent-unified.json"), "{}");
  return dir;
}

describe("defaultAgentKeyPath", () => {
  it("prefers the unified (production) key when it exists", () => {
    const dir = tmpDataDir(true);
    expect(defaultAgentKeyPath(dir)).toBe(path.join(dir, "keys", "agent-unified.json"));
  });

  it("falls back to the legacy key when no unified key exists", () => {
    const dir = tmpDataDir(false);
    expect(defaultAgentKeyPath(dir)).toBe(path.join(dir, "keys", "agent.json"));
  });
});

describe("loadConfig agent key default", () => {
  it("resolves to the unified key by default when present — the 07:32 UTC trap", () => {
    // Regression (EVIDENCE.md §16): the old hard-coded default
    // "data/keys/agent.json" pointed at the RETIRED agent after the
    // rotation, so any CLI run without CLAWBACK_AGENT_KEY silently ran
    // as the retired agent.
    const dir = tmpDataDir(true);
    const cfg = loadConfig({ CLAWBACK_DATA_DIR: dir });
    expect(cfg.agentKeyPath).toBe(path.join(dir, "keys", "agent-unified.json"));
  });

  it("falls back to the legacy key when no unified key exists", () => {
    const dir = tmpDataDir(false);
    const cfg = loadConfig({ CLAWBACK_DATA_DIR: dir });
    expect(cfg.agentKeyPath).toBe(path.join(dir, "keys", "agent.json"));
  });

  it("an explicit CLAWBACK_AGENT_KEY always wins", () => {
    const dir = tmpDataDir(true);
    const cfg = loadConfig({ CLAWBACK_DATA_DIR: dir, CLAWBACK_AGENT_KEY: "custom/key.json" });
    expect(cfg.agentKeyPath).toBe("custom/key.json");
  });
});
