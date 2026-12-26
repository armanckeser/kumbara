// Reading a bank's CSV. Every file here is invented. The failures guarded against are quiet ones: a sign or a
// date read the wrong way, a lost row, two purchases taken for one.

import { describe, expect, it } from "vitest";
import type { CsvMapping } from "../../../domain/csv-import";
import { parseCsv, textCell } from "./csv";
import { importIds, readAmount, readDate, readRows, readStatement, suggestMapping } from "./statement";

const open = (csv: string) => {
  const statement = readStatement(parseCsv(csv) ?? []);
  if (statement === null) throw new Error("no statement");
  return statement;
};
const read = (csv: string, change: Partial<CsvMapping> = {}) => {
  const statement = open(csv);
  return readRows(statement, { ...suggestMapping(statement), ...change });
};
const brief = (csv: string, change?: Partial<CsvMapping>) =>
  read(csv, change).rows.map((row) => `${row.date} ${row.description} ${row.amount}`);

describe("parseCsv", () => {
  it("keeps commas, quotes and line breaks inside quoted cells", () => {
    expect(parseCsv('\uFEFFa,"b, ""c"""\r\n\r\n"d\ne",f\r\n')).toEqual([
      { line: 1, cells: ["a", 'b, "c"'] },
      { line: 3, cells: ["d\ne", "f"] },
    ]);
  });

  it("refuses a quote that never closes instead of swallowing the rest of the file", () => {
    expect(parseCsv('Date,Description\n2026-01-05,"CAFE\n2026-01-06,SHOP')).toBeNull();
  });
});

describe("readAmount", () => {
  it.each([
    ["-12.50", "-12.50"], ["$1,234.5", "1234.50"], ["-$3", "-3.00"], ["(45.10)", "-45.10"], ["7.00-", "-7.00"],
    [".99", "0.99"], ["-0.00", "0.00"], ["12.5000", "12.50"],
  ])("reads %s as %s", (cell, amount) => expect(readAmount(cell)).toBe(amount));

  it.each(["", "abc", "1.234,56", "12,50", "1,23,456", "12.345", "1 USD", "--5", "1234567890123"])("refuses %s", (cell) =>
    expect(readAmount(cell)).toBeNull(),
  );
});

describe("readDate", () => {
  it.each([
    ["2026-01-05"], ["01/05/2026"], ["1/5/26"], ["20260105"], ["Jan 5, 2026"], ["05-Jan-26"], ["2026-01-05T09:30:00Z"], ["01/05/2026 09:30"],
  ])("reads %s", (cell) => expect(readDate(cell, "month_first")).toBe("2026-01-05"));

  it.each(["02/30/2026", "13/01/2026", "Pending", "2026", ""])("refuses %s", (cell) =>
    expect(readDate(cell, "month_first")).toBeNull(),
  );
});

describe("readRows", () => {
  it("reads one signed column, and flips it for a card that writes purchases as positive", () => {
    const csv = "Date,Description,Amount\n01/15/2026,CORNER CAFE,4.50\n01/16/2026,PAYMENT,-100.00\n";
    expect(brief(csv)).toEqual(["2026-01-15 CORNER CAFE 4.50", "2026-01-16 PAYMENT -100.00"]);
    expect(brief(csv, { amount: { _tag: "Signed", column: 2, spending: "positive" } })).toEqual([
      "2026-01-15 CORNER CAFE -4.50",
      "2026-01-16 PAYMENT 100.00",
    ]);
  });

  it("reads separate money-out and money-in columns, whichever sign the bank gives money out", () => {
    const expected = ["2026-01-15 RENT -900.00", "2026-01-16 PAY 2000.00"];
    expect(brief("Date,Description,Debit,Credit\n2026-01-15,RENT,900.00,\n2026-01-16,PAY,0.00,2000.00")).toEqual(expected);
    expect(brief("Date,Description,Debit,Credit\n2026-01-15,RENT,-900.00,\n2026-01-16,PAY,,2000.00")).toEqual(expected);
  });

  it("takes the date order from the file when one date proves it", () => {
    expect(brief("Date,Description,Amount\n03/04/2026,A,-1\n25/04/2026,B,-2")).toEqual(["2026-04-03 A -1.00", "2026-04-25 B -2.00"]);
  });

  it("reads nothing until the order is chosen when every date reads both ways", () => {
    const csv = "Date,Description,Amount\n03/04/2026,A,-1";
    expect(read(csv)).toMatchObject({ date_order: "ambiguous", rows: [], errors: [] });
    expect(brief(csv, { date_order: "day_first" })).toEqual(["2026-04-03 A -1.00"]);
  });

  it("names every line it cannot read", () => {
    const { rows, errors } = read(
      [
        "Date,Description,Amount",
        "Pending,HOLD,-5.00",
        "2026-01-15,GOOD,-1.00",
        "2026-01-15,JOES, DINER,-2.00",
        "2026-01-15,,-3.00",
        "2026-01-15,NO AMOUNT,",
        "Total,,-11.00",
      ].join("\n"),
    );
    expect(rows.map((row) => row.description)).toEqual(["GOOD"]);
    expect(errors.map((error) => error.line)).toEqual([2, 4, 5, 6, 7]);
  });

  it("skips a bank's summary block, and copes with a trailing comma on every row", () => {
    const csv = "Description,,Total\nOpening balance,,100.00\n\nDate,Description,Amount,Balance\n01/15/2026,CAFE,-4.50,95.50,\n";
    expect(open(csv)).toMatchObject({ columns: ["Date", "Description", "Amount", "Balance"], skipped_lines: 2 });
    expect(brief(csv)).toEqual(["2026-01-15 CAFE -4.50"]);
  });

  it("reads a file without column names from its first line", () => {
    const csv = '"01/15/2026","-4.50","*","","CORNER CAFE"\n"01/16/2026","-5.00","*","","BOOKSHOP"';
    expect(brief(csv, { description: 4 })).toEqual(["2026-01-15 CORNER CAFE -4.50", "2026-01-16 BOOKSHOP -5.00"]);
  });
});

describe("importIds", () => {
  it("tells two identical purchases apart, and gives an overlapping file the same ids", () => {
    const january = importIds(read("Date,Description,Amount\n2026-01-15,CAFE,-4.50\n2026-01-15,CAFE,-4.50").rows);
    const longer = importIds(
      read("Date,Description,Amount\n2026-02-01,CAFE,-4.50\n2026-01-15,CAFE,-4.5\n2026-01-15,CAFE,-4.50").rows,
    );
    expect(new Set(january).size).toBe(2);
    expect(longer.slice(1)).toEqual(january);
  });
});

describe("textCell", () => {
  it.each([
    ["=HYPERLINK(1)", "'=HYPERLINK(1)"], ["+1", "'+1"], ["-1", "'-1"], ["@SUM", "'@SUM"], [" =1", "' =1"],
    ['=A1,"x"', `"'=A1,""x"""`], ["CAFE", "CAFE"],
  ])("writes %s so a spreadsheet does not run it", (value, cell) => expect(textCell(value)).toBe(cell));
});
