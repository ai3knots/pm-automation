import { requireStaff } from "@/auth/session";
import { AppShell } from "@/components/layout/app-shell";

// This only draws the frame. Each page still checks sign-in itself,
// because a layout is not re-run on every navigation.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff("anyone");
  return <AppShell staff={{ name: staff.name, role: staff.role }}>{children}</AppShell>;
}
