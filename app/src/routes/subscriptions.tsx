import { createFileRoute, redirect } from "@tanstack/react-router";

// Old links (the README, shared demo URLs) still land on the page, now called Bills.
export const Route = createFileRoute("/subscriptions")({
  beforeLoad: () => {
    throw redirect({ to: "/bills", replace: true });
  },
});
