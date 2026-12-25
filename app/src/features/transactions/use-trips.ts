// Which charges were on a trip ("Aspen, CO"), by transaction id. The server decides (R2); a failed fetch
// yields none, so rows simply name no trip.

import { useEffect, useState } from "react";
import { apiGet } from "../../lib/api";

export function useTrips(): ReadonlyMap<string, string> {
  const [trips, setTrips] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    apiGet<{ trips: Record<string, string> }>("transactions/trips")
      .then((result) => {
        if (!cancelled) setTrips(new Map(Object.entries(result.trips)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return trips;
}
