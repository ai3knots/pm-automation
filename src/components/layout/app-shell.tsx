"use client";

import { Bot, BookOpen, Inbox, Layers, type LucideIcon, ShieldCheck, Users } from "lucide-react";
import { usePathname } from "next/navigation";

import { GuardedLink } from "@/components/layout/guarded-link";
import { SignOutButton } from "@/components/sign-out-button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { type Access, hasAccess, ROLE_LABELS, type StaffRole } from "@/lib/roles";

type Item = { label: string; href: string; icon: LucideIcon; access: Access };

const ITEMS: Item[] = [
  { label: "My work", href: "/my-work", icon: Inbox, access: "anyone" },
  { label: "Deliverables", href: "/deliverables", icon: Layers, access: "accounts" },
  { label: "Projects", href: "/projects", icon: BookOpen, access: "accounts" },
  { label: "Clients", href: "/clients", icon: Users, access: "accounts" },
  { label: "Agent inbox", href: "/agent-inbox", icon: Bot, access: "accounts" },
  { label: "Staff", href: "/staff", icon: ShieldCheck, access: "admin" },
];

type Who = { name: string; role: StaffRole };

function Navigation({ staff }: { staff: Who }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  // On a phone the menu covers the page, so it closes once a place is chosen.
  const done = () => setOpenMobile(false);
  const here = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const initials = staff.name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("");

  return (
    <Sidebar>
      <SidebarHeader className="px-4 pt-5 pb-3">
        <span className="font-heading text-xl font-semibold" translate="no">
          PM CRM
        </span>
        <span className="text-xs text-muted-foreground">Production desk</span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label="Main">
              <SidebarMenu className="gap-1">
                {ITEMS.filter((item) => hasAccess(staff.role, item.access)).map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={here(item.href)} className="h-9">
                      <GuardedLink
                        href={item.href}
                        onNavigate={done}
                        aria-current={here(item.href) ? "page" : undefined}
                      >
                        <item.icon aria-hidden="true" />
                        <span>{item.label}</span>
                      </GuardedLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t p-3">
        <GuardedLink
          href="/account"
          onNavigate={done}
          aria-current={here("/account") ? "page" : undefined}
          className="flex min-w-0 items-center gap-3 rounded-md p-1.5 hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent"
        >
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
          >
            {initials}
          </span>
          <span className="grid min-w-0">
            <span className="truncate text-sm font-semibold">{staff.name}</span>
            <span className="truncate text-xs text-muted-foreground">{ROLE_LABELS[staff.role]}</span>
          </span>
        </GuardedLink>
        <SignOutButton />
      </SidebarFooter>
    </Sidebar>
  );
}

/** The menu at the side (behind a button on a phone) and the page beside it. */
export function AppShell({ staff, children }: { staff: Who; children: React.ReactNode }) {
  return (
    <SidebarProvider>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Navigation staff={staff} />
      <SidebarInset id="main" tabIndex={-1} className="min-w-0 bg-background outline-none">
        <div className="flex items-center gap-3 border-b bg-card px-4 py-2 md:hidden">
          <SidebarTrigger />
          <span className="font-heading font-semibold" translate="no">
            PM CRM
          </span>
        </div>
        {/* Boards take the whole width. */}
        <div className="mx-auto w-full max-w-6xl px-4 py-6 has-[[data-wide]]:max-w-none sm:px-8 sm:py-8">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
