// CSV text <-> cells (RFC 4180). Pure.

export interface CsvRecord {
  readonly line: number; // 1-based line the record starts on
  readonly cells: ReadonlyArray<string>;
}

/** Split CSV text into records, dropping blank lines. Returns null when a quote never closes, because the rest
 *  of the file would silently collapse into one cell. */
export const parseCsv = (input: string): ReadonlyArray<CsvRecord> | null => {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;

  const endRecord = () => {
    cells.push(cell.trim());
    if (cells.some((value) => value.length > 0)) records.push({ line: startLine, cells });
    cells = [];
    cell = "";
    startLine = line;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\n") line += 1;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === ",") {
      cells.push(cell.trim());
      cell = "";
    } else if (char === "\n") endRecord();
    else cell += char;
  }
  if (quoted) return null;
  endRecord();
  return records;
};

/** A spreadsheet runs a cell that starts with one of these as a formula. */
const STARTS_A_FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/;

/** Bank text is written by strangers, so a leading apostrophe makes a spreadsheet read it as text. */
export const textCell = (value: string): string =>
  quoteCell(STARTS_A_FORMULA.test(value) ? `'${value}` : value);

export const quoteCell = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
