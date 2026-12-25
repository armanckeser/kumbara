import { useEffect } from "react";
import { createRootRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { trackScreen } from "@/lib/usage";
import { EntitySheetHost, rootSearchSchema } from "@/app/entity-sheet";
import { TabBar } from "@/app/tab-bar";
import { DemoCredit } from "@/components/demo-credit";
import { DevTools } from "@/components/dev-tools";
import { IOSInstallCoach } from "@/components/ios-install-coach";
import { RuleQuestionHost } from "@/features/rules/rule-question-prompt";

export const Route = createRootRoute({ component: RootLayout, validateSearch: rootSearchSchema });

/** One "view" event per page or sheet you open (lib/usage.ts). */
function useTrackScreens() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { sheet } = Route.useSearch();
  useEffect(() => trackScreen(pathname, sheet), [pathname, sheet]);
}

function RootLayout() {
  useTrackScreens();
  return (
    <div className="min-h-[100dvh] pt-[env(safe-area-inset-top)]">
        {/* Bottom padding clears the floating pill so the last row is never hidden behind it — including
            the iOS home-indicator inset, which pushed the pill up over the last card on phones. */}
        <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-10">
          <Outlet />
          {import.meta.env.VITE_DEMO === "1" && <DemoCredit />}
        </main>
        <TabBar />
        <DevTools />
        <IOSInstallCoach />
        {/* "What makes this one different?" — asked after any categorize write that contradicts a merchant. */}
        <RuleQuestionHost />
        <EntitySheetHost />
    </div>
  );
}
