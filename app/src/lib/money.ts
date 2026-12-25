const CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const MINUS = "−";

export type Direction = "in" | "out" | "none";

/** Which way money moved. Anything under half a cent is no movement. */
export const directionOf = (value: number): Direction => (value >= 0.005 ? "in" : value <= -0.005 ? "out" : "none");

const magnitude = (value: number, whole: boolean): string => (whole ? WHOLE : CENTS).format(Math.abs(value));

/** A level, such as a balance or a total: "$1,264.48", or "−$1,264.48" when it is owed. */
export const formatMoney = (value: number, { whole = false }: { whole?: boolean } = {}): string =>
  `${directionOf(value) === "out" ? MINUS : ""}${magnitude(value, whole)}`;

/** A movement: "+$120.00" in, "−$58.50" out, "$0.00" for nothing. */
export const formatFlow = (value: number, { whole = false }: { whole?: boolean } = {}): string => {
  const direction = directionOf(value);
  const sign = direction === "in" ? "+" : direction === "out" ? MINUS : "";
  return `${sign}${magnitude(value, whole)}`;
};

/** A level split for display with small cents: { dollars: "$4,748", cents: ".58" }. */
export const splitCents = (value: number): { dollars: string; cents: string } => {
  const text = formatMoney(value);
  const dot = text.lastIndexOf(".");
  return { dollars: text.slice(0, dot), cents: text.slice(dot) };
};
