const pad = (value: number): string => String(value).padStart(2, "0");

/** Today's "YYYY-MM-DD" where the user is. `toISOString` would give the UTC date, a day ahead in the evening. */
export const localIsoDate = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/** The "YYYY-MM" month it is where the user is. */
export const currentMonth = (now: Date = new Date()): string => localIsoDate(now).slice(0, 7);

/** Shift a "YYYY-MM-DD" date by whole days. */
export const addDays = (isoDate: string, days: number): string => {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
};

const WEEKDAY_MONTH_DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });
const FULL_DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** "Today", "Yesterday", "Thu, Dec 4" this year, "Dec 4, 2025" before it. */
export const dayLabel = (isoDate: string, today: string = localIsoDate()): string => {
  if (isoDate === today) return "Today";
  if (isoDate === addDays(today, -1)) return "Yesterday";
  const date = new Date(`${isoDate}T00:00:00`);
  return isoDate.slice(0, 4) === today.slice(0, 4) ? WEEKDAY_MONTH_DAY.format(date) : FULL_DATE.format(date);
};
