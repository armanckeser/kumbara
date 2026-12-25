import { describe, expect, it } from "vitest";
import { formatFlow, formatMoney, splitCents } from "./money";

describe("money", () => {
  it("signs a movement both ways and leaves zero unsigned", () => {
    expect(formatFlow(120)).toBe("+$120.00");
    expect(formatFlow(-58.5)).toBe("−$58.50");
    expect(formatFlow(-0.001)).toBe("$0.00");
  });

  it("shows a level without a plus, and a debt with a minus", () => {
    expect(formatMoney(115679.27)).toBe("$115,679.27");
    expect(formatMoney(-1264.48, { whole: true })).toBe("−$1,264");
  });

  it("splits cents off for the large figure", () => {
    expect(splitCents(4748.58)).toEqual({ dollars: "$4,748", cents: ".58" });
    expect(splitCents(-12)).toEqual({ dollars: "−$12", cents: ".00" });
  });
});
