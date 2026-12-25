import { describe, expect, it } from "vitest";
import { cardCredits, type CreditFact } from "./card-credit";

const fact = (description_raw: string, date: string, amount: number, account_id = "card-a"): CreditFact => ({
  account_id,
  description_raw,
  date,
  amount,
});

const DINING = "BANK DINING CREDIT";
const monthly = (months: ReadonlyArray<string>): CreditFact[] =>
  months.map((month) => fact(DINING, `${month}-12`, 15));

describe("cardCredits", () => {
  it("reports the whole monthly cap as left when this month's credit has not posted", () => {
    const credits = cardCredits(monthly(["2030-01", "2030-02", "2030-03", "2030-04"]), "2030-05-20");
    expect(credits).toEqual([
      expect.objectContaining({ cadence: "monthly", cap: 15, used: 0, left: 15, period_end: "2030-05-31" }),
    ]);
  });

  it("subtracts a partial credit already earned this month", () => {
    const facts = [...monthly(["2030-01", "2030-02", "2030-03"]), fact(DINING, "2030-04-02", 5)];
    expect(cardCredits(facts, "2030-04-20")[0]).toMatchObject({ used: 5, left: 10 });
  });

  it("reads a half-yearly credit split over two months as half-yearly, not monthly", () => {
    const facts = [
      fact("BANK TABLE CREDIT", "2029-01-15", 40),
      fact("BANK TABLE CREDIT", "2029-07-15", 40),
      fact("BANK TABLE CREDIT", "2030-01-10", 15),
      fact("BANK TABLE CREDIT", "2030-02-10", 25),
      fact("BANK TABLE CREDIT", "2030-07-10", 40),
    ];
    expect(cardCredits(facts, "2030-12-01")[0]).toMatchObject({
      cadence: "semiannual",
      cap: 40,
      left: 0,
      period_end: "2030-12-31",
    });
  });

  it("keeps a monthly credit seen in only two months as monthly", () => {
    const facts = [fact("BANK COFFEE CREDIT", "2030-03-05", 5), fact("BANK COFFEE CREDIT", "2030-05-05", 5)];
    expect(cardCredits(facts, "2030-06-20")[0]).toMatchObject({ cadence: "monthly", cap: 5, left: 5 });
  });

  it("leaves out credits with no repeating total, like points paying for travel", () => {
    const facts = [
      fact("POINTS TRAVEL CREDIT", "2030-01-03", 120),
      fact("POINTS TRAVEL CREDIT", "2030-02-03", 75),
      fact("POINTS TRAVEL CREDIT", "2030-04-03", 210),
    ];
    expect(cardCredits(facts, "2030-05-01")).toEqual([]);
  });

  it("leaves out a large repeating credit, which is a rebate rather than a perk", () => {
    const facts = ["2030-01", "2030-02", "2030-03"].map((month) => fact("RENT ACH CREDIT", `${month}-05`, 2000));
    expect(cardCredits(facts, "2030-04-01")).toEqual([]);
  });

  it("drops a credit from a card that stopped paying it over a year ago", () => {
    expect(cardCredits(monthly(["2028-01", "2028-02", "2028-03"]), "2030-05-01")).toEqual([]);
  });
});
