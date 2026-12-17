"use client";

import {
  BadgeDollarSign,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Inbox,
  Layers,
  type LucideIcon,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { usePathname } from "next/navigation";

import { CommandPalette } from "@/components/layout/command-palette";
import { GuardedLink } from "@/components/layout/guarded-link";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { SignOutButton } from "@/components/sign-out-button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { ROLE_LABELS, type StaffRole } from "@/lib/roles";

export type AppCapabilities = {
  canLeads: boolean;
  canProjects: boolean;
  canClientWork: boolean;
  canSales: boolean;
  canAnalytics: boolean;
  canAgentInbox: boolean;
  canStaff: boolean;
  canSettings: boolean;
};

type Item = {
  label: string;
  href: string;
  icon: LucideIcon;
  capability?: keyof AppCapabilities;
};

type NavGroup = {
  label: string;
  items: Item[];
};

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Work",
    items: [
      { label: "My work", href: "/my-work", icon: Inbox },
      { label: "Client work", href: "/client-work", icon: Layers, capability: "canClientWork" },
      { label: "Projects", href: "/projects", icon: BookOpen, capability: "canProjects" },
      { label: "Notifications", href: "/notifications", icon: Bell },
    ],
  },
  {
    label: "Pipeline",
    items: [
      { label: "Leads", href: "/leads", icon: Users, capability: "canLeads" },
      { label: "Sales", href: "/sales", icon: BadgeDollarSign, capability: "canSales" },
      { label: "Analytics", href: "/analytics", icon: BarChart3, capability: "canAnalytics" },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Agent inbox", href: "/agent-inbox", icon: Bot, capability: "canAgentInbox" },
      { label: "Staff", href: "/staff", icon: ShieldCheck, capability: "canStaff" },
      { label: "Settings", href: "/settings", icon: Settings, capability: "canSettings" },
    ],
  },
];

type Who = { name: string; role: StaffRole; roleLabel?: string };

function Navigation({ staff, capabilities }: { staff: Who; capabilities: AppCapabilities }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  // On a phone the menu covers the page, so it closes once a place is chosen.
  const done = () => setOpenMobile(false);
  const here = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const initials = staff.name
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const visibleGroups = NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.filter((item) => !item.capability || capabilities[item.capability]),
  })).filter((group) => group.items.length > 0);

  return (
    <Sidebar>
      <SidebarHeader className="px-4 pt-5 pb-3">
        <span className="font-heading text-xl font-semibold" translate="no">
          PM CRM
        </span>
        <span className="text-xs text-muted-foreground">Production desk</span>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          {visibleGroups.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-0.5">
                  {group.items.map((item) => (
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
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t p-3">
        <GuardedLink
          href="/account"
          onNavigate={done}
          aria-current={here("/account") ? "page" : undefined}
          className="flex min-w-0 items-center gap-3 rounded-md p-1.5 hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent"
        >
          <Avatar className="size-9 shrink-0">
            <AvatarFallback className="bg-primary text-sm font-semibold text-primary-foreground">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span className="grid min-w-0">
            <span className="truncate text-sm font-semibold">{staff.name}</span>
            <span className="truncate text-xs text-muted-foreground">
              {staff.roleLabel ?? ROLE_LABELS[staff.role]}
            </span>
          </span>
        </GuardedLink>
        <SignOutButton />
      </SidebarFooter>
    </Sidebar>
  );
}

/** The menu at the side (collapsible on desktop, behind a button on a phone) and the page beside it. */
export function AppShell({
  staff,
  capabilities,
  defaultSidebarOpen = true,
  children,
}: {
  staff: Who;
  capabilities: AppCapabilities;
  defaultSidebarOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SidebarProvider defaultOpen={defaultSidebarOpen}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Navigation staff={staff} capabilities={capabilities} />
      <SidebarInset className="min-w-0 bg-background">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-card px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger title="Toggle sidebar (⌘B)" />
            <span className="font-heading font-semibold md:hidden" translate="no">
              PM CRM
            </span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <CommandPalette capabilities={capabilities} />
            <NotificationBell />
          </div>
        </header>
        {/* Boards take the whole width. */}
        <div
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl px-4 py-6 outline-none has-[[data-wide]]:max-w-none sm:px-8 sm:py-8"
        >
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
