import { useMemo } from "react";
import { useTransactionItems } from "@/features/transactions/use-transaction-items";
import { openInboxQuestionCount } from "@/features/home/home-summary";

/** How many charges still need a decision: the same count the To-sort page lists. */
export function useToSortCount(): number {
  const { items } = useTransactionItems();
  return useMemo(() => openInboxQuestionCount(items), [items]);
}
