import { Home, LineChart, PieChart, Receipt, Settings, type LucideIcon } from "lucide-react";

export interface Page {
  readonly to: string;
  readonly label: string;
}

export interface Section {
  readonly label: string;
  readonly icon: LucideIcon;
  /** The first page is where the section's tab lands. */
  readonly pages: readonly [Page, ...Page[]];
}

export const TODAY: Section = { label: "Today", icon: Home, pages: [{ to: "/", label: "Today" }] };

export const ACTIVITY: Section = {
  label: "Activity",
  icon: Receipt,
  pages: [
    { to: "/transactions", label: "All" },
    { to: "/inbox", label: "To sort" },
  ],
};

export const PLAN: Section = {
  label: "Plan",
  icon: PieChart,
  pages: [
    { to: "/budget", label: "Budget" },
    { to: "/bills", label: "Bills" },
    { to: "/trends", label: "Trends" },
    { to: "/stories", label: "Stories" },
  ],
};

export const WEALTH: Section = {
  label: "Wealth",
  icon: LineChart,
  pages: [
    { to: "/accounts", label: "Accounts" },
    { to: "/investments", label: "Investments" },
  ],
};

export const SETTINGS: Section = {
  label: "Settings",
  icon: Settings,
  pages: [
    { to: "/settings", label: "General" },
    { to: "/rules", label: "Rules" },
    { to: "/merchants", label: "Merchants" },
  ],
};

/** The bottom tabs, in order. Settings is reached from Today, not from a tab. */
export const TABS: readonly Section[] = [TODAY, ACTIVITY, PLAN, WEALTH];

const ALL: readonly Section[] = [...TABS, SETTINGS];

/** Detail pages that belong to a section without being one of its segments. */
const DETAIL_PARENTS: ReadonlyArray<readonly [prefix: string, section: Section]> = [["/holdings", WEALTH]];

const matches = (pathname: string, to: string): boolean =>
  to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

export function sectionOf(pathname: string): Section | undefined {
  return (
    ALL.find((section) => section.pages.some((page) => matches(pathname, page.to))) ??
    DETAIL_PARENTS.find(([prefix]) => matches(pathname, prefix))?.[1]
  );
}

export function pageOf(pathname: string): Page | undefined {
  return sectionOf(pathname)?.pages.find((page) => matches(pathname, page.to));
}
