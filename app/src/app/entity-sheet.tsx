// Entity sheets: a merchant (and later an account or a category) opens in a sheet over whatever page you
// are on, addressed by the URL's `sheet` param ("merchant/<key>"). Any page links to one with
// `search: (prev) => ({ ...prev, sheet: sheetParam(ref) })`, Back closes it, and a sheet links on to the next.

import { useNavigate, useSearch } from "@tanstack/react-router";
import { z } from "zod";
import { MerchantSheet } from "@/features/merchants/merchant-sheet";

export const rootSearchSchema = z.object({ sheet: z.string().optional() });

export type EntityRef = { readonly kind: "merchant"; readonly key: string };

export const sheetParam = (ref: EntityRef): string => `${ref.kind}/${encodeURIComponent(ref.key)}`;

export const parseSheetParam = (param: string | undefined): EntityRef | null => {
  const match = param?.match(/^merchant\/(.+)$/);
  if (match == null) return null;
  try {
    return { kind: "merchant", key: decodeURIComponent(match[1]) };
  } catch {
    return null;
  }
};

/** Open an entity sheet on top of the current page. */
export function useOpenSheet(): (ref: EntityRef) => void {
  const navigate = useNavigate();
  return (ref) => void navigate({ to: ".", search: (prev) => ({ ...prev, sheet: sheetParam(ref) }), resetScroll: false });
}

/** Mounted once in the root layout: renders whichever sheet the URL names. */
export function EntitySheetHost() {
  const { sheet } = useSearch({ strict: false });
  const navigate = useNavigate();
  const ref = parseSheetParam(sheet);
  const close = () =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, sheet: undefined }), replace: true, resetScroll: false });

  return <MerchantSheet merchantKey={ref?.kind === "merchant" ? ref.key : null} onClose={close} />;
}
