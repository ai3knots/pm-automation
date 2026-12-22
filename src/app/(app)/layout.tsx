import { cookies } from "next/headers";

import { requireStaff } from "@/auth/session";
import { AppShell, type AppCapabilities } from "@/components/layout/app-shell";
import { can } from "@/lib/rbac";
import { ROLE_LABELS } from "@/lib/roles";

// This only draws the frame. Each page still checks sign-in itself,
// because a layout is not re-run on every navigation.
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const staff = await requireStaff("anyone");
  const cookieStore = await cookies();
  const sidebarCookie = cookieStore.get("sidebar_state")?.value;
  const defaultSidebarOpen = sidebarCookie !== "false";

  const capabilities: AppCapabilities = {
    canLeads: can(staff, "leads.read"),
    canProjects: can(staff, "projects.read"),
    canClientWork:
      can(staff, "client_comms.read") || can(staff, "projects.financials.read") || can(staff, "projects.review"),
    canClientChat: can(staff, "client_comms.read"),
    canSales: can(staff, "projects.financials.read") || can(staff, "leads.write"),
    canAnalytics: can(staff, "projects.financials.read") || can(staff, "leads.read"),
    canAgentInbox: can(staff, "agent.inbox.read"),
    canStaff:
      can(staff, "staff.read") ||
      can(staff, "roles.manage") ||
      can(staff, "security.manage") ||
      can(staff, "audit.read"),
    canSettings: can(staff, "agent.admin"),
  };

  const roleLabel = staff.roles.find((r) => r.isPrimary)?.name ?? ROLE_LABELS[staff.role];

  return (
    <AppShell
      staff={{ name: staff.name, role: staff.role, roleLabel }}
      capabilities={capabilities}
      defaultSidebarOpen={defaultSidebarOpen}
    >
      {children}
    </AppShell>
  );
}
