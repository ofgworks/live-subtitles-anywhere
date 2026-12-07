import { describe, expect, it } from "vitest";
import { RateBudget } from "../lib/budget";

describe("RateBudget", () => {
  it("allows an initial burst and refills one request per interval", () => {
    const budget = new RateBudget({ perMinute: 12, burst: 2 }, 100);
    expect(budget.available(100)).toBe(2);
    budget.spend(100);
    budget.spend(100);
    expect(budget.waitMs(100)).toBe(5000);
    expect(budget.available(2600)).toBe(0.5);
    expect(budget.waitMs(5100)).toBe(0);
    budget.spend(5100);
    expect(budget.waitMs(5100)).toBe(5000);
  });

  it("caps accumulated tokens at the configured burst", () => {
    const budget = new RateBudget({ perMinute: 60, burst: 3 }, 0);
    budget.spend(0);
    expect(budget.available(60000)).toBe(3);
    expect(budget.waitMs(60000)).toBe(0);
  });
});
