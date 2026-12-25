import { useMemo } from "react";
import { useLiveQuery } from "@tanstack/react-db";
import {
  incomeSourceCollection,
  merchantCollection,
  recurringSeriesCollection,
  type IncomeSource,
  type Merchant,
  type RecurringSeries,
} from "@/lib/collections";
import { localIsoDate } from "@/lib/calendar";
import type { PayCadence } from "../../../domain/paycheck";
import { buildSections, type SubscriptionSections } from "./sections";

export interface RecurringSections {
  readonly sections: SubscriptionSections;
  /** merchant_keys an income source already claims as a paycheck. */
  readonly paycheckMerchantKeys: ReadonlySet<string>;
}

/** Every recurring series, sorted into income, subscriptions, bills, ended and muted. */
export function useRecurringSections(): RecurringSections {
  const { data: seriesData } = useLiveQuery((q) =>
    q.from({ recurringSeriesCollection }).select(({ recurringSeriesCollection }) => recurringSeriesCollection),
  );
  const { data: merchantData } = useLiveQuery((q) =>
    q.from({ merchantCollection }).select(({ merchantCollection }) => merchantCollection),
  );
  const { data: incomeSourceData } = useLiveQuery((q) =>
    q.from({ incomeSourceCollection }).select(({ incomeSourceCollection }) => incomeSourceCollection),
  );

  // A linked paycheck's authored cadence is the truth; detection can't express "twice a month".
  const cadenceByMerchantKey = useMemo(() => {
    const map = new Map<string, PayCadence>();
    for (const source of (incomeSourceData ?? []) as IncomeSource[]) {
      if (source.merchant_key !== null) map.set(source.merchant_key, source.cadence);
    }
    return map;
  }, [incomeSourceData]);

  const sections = useMemo(() => {
    const canonicalNames = new Map<string, string>();
    for (const merchant of (merchantData ?? []) as Merchant[]) {
      canonicalNames.set(merchant.merchant_key, merchant.canonical_name);
    }
    return buildSections((seriesData ?? []) as RecurringSeries[], canonicalNames, localIsoDate(), cadenceByMerchantKey);
  }, [seriesData, merchantData, cadenceByMerchantKey]);

  const paycheckMerchantKeys = useMemo(() => new Set(cadenceByMerchantKey.keys()), [cadenceByMerchantKey]);
  return { sections, paycheckMerchantKeys };
}
