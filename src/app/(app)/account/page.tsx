import type { Metadata } from "next";
import { requireStaff } from "@/auth/session";
import { PasswordForm } from "@/components/account/password-form";
import { ROLE_LABELS } from "@/lib/domain";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const staff = await requireStaff();
  return (
    <div className="grid max-w-sm gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Account</h1>
        <p className="text-muted-foreground">
          {staff.name} · {staff.email} · {ROLE_LABELS[staff.role]}
        </p>
      </div>
      <PasswordForm />
    </div>
  );
}
