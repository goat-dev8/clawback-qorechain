import { describe, expect, it } from "vitest";
import {
  HEARTBEAT_INTERVAL_BLOCKS,
  HEARTBEAT_MSG_TYPE_URL,
  HEARTBEAT_RULE,
  heartbeatDetails,
  heartbeatDue,
  nextHeartbeatHeight,
} from "../src/heartbeat.js";

describe("heartbeat schedule", () => {
  it("the interval is fixed at 1200 blocks (~29 min)", () => {
    expect(HEARTBEAT_INTERVAL_BLOCKS).toBe(1200);
  });

  it("a fresh watcher (no heartbeat yet) is due immediately", () => {
    expect(heartbeatDue(0, 11016000)).toBe(true);
    expect(nextHeartbeatHeight(0)).toBe(0);
  });

  it("is not due inside the interval, due exactly at its end", () => {
    expect(heartbeatDue(11016000, 11016000 + 1199)).toBe(false);
    expect(heartbeatDue(11016000, 11016000 + 1200)).toBe(true);
    expect(heartbeatDue(11016000, 11016000 + 1201)).toBe(true);
    expect(nextHeartbeatHeight(11016000)).toBe(11016000 + 1200);
  });
});

describe("heartbeatDetails", () => {
  it("builds a sealed, keep-decision heartbeat entry", () => {
    const d = heartbeatDetails({
      owner: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      agentAddress: "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
      height: 11016000,
      decisionsLogged: 215,
      watcherMode: "local",
      ts: "2026-11-30T09:00:00.000Z",
    });
    expect(d.kind).toBe("heartbeat");
    expect(d.decision).toBe("keep");
    expect(d.rulesHit).toEqual([HEARTBEAT_RULE]);
    expect(d.msgTypeUrl).toBe(HEARTBEAT_MSG_TYPE_URL);
    expect(d.grantee).toBe("qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l");
    expect(d.grantExpiration).toBeNull();
    expect(d.explanation).toContain("11016000");
    expect(d.explanation).toContain("1200 blocks");
    expect(d.explanation).toContain("local");
  });
});
