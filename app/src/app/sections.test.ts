import { describe, expect, it } from "vitest";
import { ACTIVITY, PLAN, SETTINGS, TODAY, WEALTH, pageOf, sectionOf } from "./sections";

describe("sectionOf", () => {
  it("puts every page under the job it serves", () => {
    expect(sectionOf("/")).toBe(TODAY);
    expect(sectionOf("/inbox")).toBe(ACTIVITY);
    expect(sectionOf("/bills")).toBe(PLAN);
    expect(sectionOf("/stories/abc")).toBe(PLAN);
    expect(sectionOf("/holdings")).toBe(WEALTH);
    expect(sectionOf("/rules")).toBe(SETTINGS);
  });

  it("does not let Today's '/' swallow every path", () => {
    expect(sectionOf("/nowhere")).toBeUndefined();
    expect(pageOf("/budget")?.label).toBe("Budget");
  });

  it("does not match a page by a shared prefix", () => {
    expect(sectionOf("/billsx")).toBeUndefined();
  });
});
