import {
  Link,
  Outlet,
  useNavigate,
  useRouteContext,
  useRouterState,
} from "@tanstack/react-router";
import {
  Activity,
  CalendarDays,
  Home,
  MessageCircle,
  Settings,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useSoftwareKeyboard } from "@/lib/use-software-keyboard";
import { formatLocalDate, localDateOffset } from "@/lib/date";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages.js";

const NAV_ITEMS = [
  { label: m.layout_nav_today(), to: "/" as const, icon: Home },
  {
    label: m.layout_nav_activities(),
    to: "/activities" as const,
    icon: Activity,
  },
  { label: m.layout_nav_plan(), to: "/plan" as const, icon: CalendarDays },
  { label: m.layout_nav_coach(), to: "/coach" as const, icon: MessageCircle },
  { label: m.layout_nav_settings(), to: "/settings" as const, icon: Settings },
];

export function WorkspaceLayout() {
  useEffect(() => {
    document.getElementById("splash")?.remove();
  }, []);

  return (
    <main className="min-h-screen bg-stone-950 text-stone-50">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-[min(1rem,5vw)] pt-[max(1.25rem,env(safe-area-inset-top))] pb-[calc(var(--nav-height,5rem)+2rem)] sm:px-10 sm:pt-12">
        <header className="@container flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 @max-[13rem]:gap-1">
            <img
              src="/brand/correplatano-mobile-launcher.webp"
              alt=""
              className="size-8 rounded-xl ring-1 ring-yellow-300/30 @max-[13rem]:hidden"
            />
            <span className="font-semibold tracking-tight wrap-anywhere">
              {m.layout_app_name()}
            </span>
          </div>
          <details className="hidden text-sm lg:block">
            <summary>{m.v_shortcuts()}</summary>
            {NAV_ITEMS.map((item, i) => (
              <div
                className="flex items-center justify-between gap-5 py-1"
                key={item.to}
              >
                <kbd>{shortcut(i)}</kbd>
                {item.label}
              </div>
            ))}
          </details>
          <time
            className="text-sm font-medium text-stone-400"
            dateTime={localDateOffset(0)}
          >
            {formatLocalDate(localDateOffset(0))}
          </time>
        </header>
        <SharedImportBanner />
        <Outlet />
      </div>
      <BottomNav />
    </main>
  );
}

function shortcut(i: number) {
  return "Alt+Shift+" + (i + 1);
}
function BottomNav() {
  const { visible: keyboardVisible } = useSoftwareKeyboard();
  const { coachRuns } = useRouteContext({ from: "__root__" });
  const coachRun = useSyncExternalStore(
    coachRuns.subscribe,
    coachRuns.getSnapshot,
  );
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        !e.altKey ||
        !e.shiftKey ||
        !/^Digit[1-5]$/.test(e.code)
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest("input,textarea,select,[role=textbox]"))
      )
        return;
      if (document.querySelector('dialog[open],[aria-modal="true"]')) return;
      const link =
        nav.current?.querySelectorAll<HTMLAnchorElement>("a")[
          Number(e.code.slice(-1)) - 1
        ];
      if (link) {
        e.preventDefault();
        link.click();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const element = nav.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement.style;
    const update = () =>
      root.setProperty("--nav-height", element.offsetHeight + "px");
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty("--nav-height");
    };
  }, [keyboardVisible]);

  if (keyboardVisible) return null;

  return (
    <nav
      ref={nav}
      aria-label={m.layout_nav_region_label()}
      className="@container fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-stone-950/95 backdrop-blur"
    >
      <ul className="mx-auto flex max-w-5xl flex-wrap items-stretch justify-around px-1 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {NAV_ITEMS.map(({ label, to, icon: Icon }, i) => {
          const isActive =
            to === "/"
              ? pathname === "/"
              : pathname === to || pathname.startsWith(`${to}/`);
          return (
            <li
              key={to}
              className="min-w-0 flex-auto @max-[19rem]:flex-[1_1_27%] @max-[19rem]:nth-2:basis-[40%]"
            >
              <Link
                to={to}
                aria-keyshortcuts={shortcut(i)}
                id={to === "/activities" ? "nav-activities" : undefined}
                activeOptions={{ exact: to === "/" }}
                title={m.layout_nav_open_tooltip({ page: label })}
                aria-label={
                  to === "/coach" && coachRun?.status === "streaming"
                    ? m.layout_nav_coach_streaming()
                    : undefined
                }
                aria-current={isActive ? "page" : undefined}
                className="group flex flex-col items-center gap-0.5 rounded-xl px-0.5 py-1.5 text-center text-xs font-medium text-stone-400 transition-colors hover:text-stone-100 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none aria-[current=page]:text-yellow-300 @max-[19rem]:py-0.5"
              >
                <span className="relative flex justify-center rounded-full px-3 py-1 group-aria-[current=page]:bg-yellow-300/10 @max-[19rem]:px-2 @max-[19rem]:py-0.5">
                  <Icon
                    className="size-5 max-h-6 max-w-6 @max-[19rem]:size-[22px]"
                    aria-hidden="true"
                  />
                  {to === "/coach" && coachRun?.status === "streaming" ? (
                    <span
                      className="absolute -top-1 -right-1 size-2 animate-pulse rounded-full bg-emerald-300 motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
                <span className="max-w-full wrap-anywhere">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SharedImportBanner() {
  const { watchOpenedFits, queryClient } = useRouteContext({
    from: "__root__",
  });
  const navigate = useNavigate();
  const [status, setStatus] = useState<string>();

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void watchOpenedFits(
      (job) => {
        if (active) {
          queryClient.setQueryData(["import-job", job.id], job);
          setStatus(m.layout_import_started());
          void navigate({
            to: "/activities",
            search: { importJob: job.id, sport: "all" },
          });
        }
      },
      () => {
        if (active) {
          void queryClient.invalidateQueries({ queryKey: ["activities"] });
        }
      },
    ).then((stop) => {
      if (active) {
        unlisten = stop;
      } else {
        stop();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [watchOpenedFits, queryClient, navigate]);

  if (status === undefined) {
    return null;
  }
  return (
    <p
      role="status"
      className="mt-4 rounded-2xl border border-yellow-300/30 bg-yellow-300/5 px-4 py-3 text-sm text-yellow-200"
    >
      {status}
    </p>
  );
}

export function WorkspaceBackLink({
  to,
  children,
}: {
  to: "/activities" | "/settings" | "/";
  children: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "inline-flex min-h-11 w-fit items-center rounded-xl border border-white/15",
        "px-5 text-sm font-semibold transition-colors hover:bg-white/5",
      )}
    >
      {children}
    </Link>
  );
}
