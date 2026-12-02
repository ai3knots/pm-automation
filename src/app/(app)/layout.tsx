import Link from "next/link";

import { requireStaff } from "@/auth/session";
import { SignOutButton } from "@/components/sign-out-button";
import { ROLE_LABELS } from "@/lib/domain";

// This only draws the header. Each page still checks sign-in itself,
// because a layout is not re-run on every navigation.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-6 px-6 py-3">
          <span className="font-semibold">PM CRM</span>
          <nav className="flex gap-4 text-sm">
            <Link className="hover:underline" href="/my-work">
              My work
            </Link>
            <Link className="hover:underline" href="/projects">
              Projects
            </Link>
            <Link className="hover:underline" href="/clients">
              Clients
            </Link>
            {staff.role === "admin" && (
              <Link className="hover:underline" href="/staff">
                Staff
              </Link>
            )}
          </nav>
          <Link className="ml-auto text-sm text-muted-foreground hover:underline" href="/account">
            {staff.name} · {ROLE_LABELS[staff.role]}
          </Link>
          <SignOutButton />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-6 py-8">{children}</main>
    </>
  );
}
