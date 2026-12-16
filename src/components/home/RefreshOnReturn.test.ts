import { describe, it, expect } from "vitest";
import { shouldRefresh } from "./RefreshOnReturn";

const MIN = 60_000;

describe("shouldRefresh", () => {
  it("refreshes after 5+ minutes hidden", () => {
    expect(shouldRefresh(10 * MIN, 5 * MIN, 0)).toBe(true);
  });
  it("ignores short absences", () => {
    expect(shouldRefresh(9 * MIN, 5 * MIN + 1, 0)).toBe(false);
  });
  it("never refreshes without a prior hide", () => {
    expect(shouldRefresh(100 * MIN, null, 0)).toBe(false);
  });
  it("refreshes at most once per minute", () => {
    expect(shouldRefresh(10 * MIN, 0, 10 * MIN - 30_000)).toBe(false);
    expect(shouldRefresh(10 * MIN, 0, 10 * MIN - MIN)).toBe(true);
  });
});
