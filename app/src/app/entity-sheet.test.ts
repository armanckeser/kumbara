import { describe, expect, it } from "vitest";
import { parseSheetParam, sheetParam } from "./entity-sheet";

describe("sheet param", () => {
  it("round-trips a merchant key with spaces and slashes", () => {
    const ref = { kind: "merchant", key: "tst* hatch/44" } as const;
    expect(parseSheetParam(sheetParam(ref))).toEqual(ref);
  });
  it("ignores an unknown kind or an empty key", () => {
    expect(parseSheetParam("planet/mars")).toBeNull();
    expect(parseSheetParam("merchant/")).toBeNull();
    expect(parseSheetParam("merchant")).toBeNull();
    expect(parseSheetParam(undefined)).toBeNull();
  });
});
