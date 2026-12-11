import { Link, useRouterState } from "@tanstack/react-router";
import { BarChart3, BookOpen, Calendar, CalendarClock, History, Home, LogOut, MessageSquareText } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";

type NavItem = {
  readonly to: "/" | "/attendance" | "/calendar" | "/subjects" | "/timetable" | "/chat";
  readonly label: string;
  readonly icon: typeof Home;
};

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  { to: "/", label: "Home", icon: Home },
  { to: "/attendance", label: "Attendance", icon: BarChart3 },
  { to: "/subjects", label: "Subjects", icon: BookOpen },
  { to: "/calendar", label: "Calendar", icon: Calendar },
  { to: "/timetable", label: "Timetable", icon: CalendarClock },
  { to: "/chat", label: "Chat", icon: MessageSquareText },
];

export function AppShell({ children }: { readonly children: ReactNode }): ReactElement {
  const { profile, signOut } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <div className="min-h-screen bg-background text-foreground pb-20 sm:pb-8">
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-xs font-bold text-primary ring-1 ring-primary/30">
              A
            </div>
            <div>
              <p className="text-sm font-semibold leading-none tracking-tight">Attend</p>
              {profile !== null && profile.program !== null ? (
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  @{profile.username} · {profile.program} S{profile.semester ?? "-"}
                  {profile.section !== null && profile.section.length > 0
                    ? ` · ${profile.section}`
                    : ""}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button asChild type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground">
              <Link to="/audit" aria-label="Audit History"><History className="h-4 w-4" /></Link>
            </Button>
            <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                void signOut();
              }}
              aria-label="Sign out"
              className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-4">{children}</main>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-card/95 backdrop-blur-md sm:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium transition-colors",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
