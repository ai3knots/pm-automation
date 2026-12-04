import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { PasswordForm } from "@/components/account/password-form";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ROLE_LABELS } from "@/lib/domain";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const staff = await requireStaff("anyone");
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader title="Account" />
      <Section title="You">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Name</dt>
          <dd className="wrap-anywhere">{staff.name}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd className="break-all">{staff.email}</dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd>{ROLE_LABELS[staff.role]}</dd>
        </dl>
      </Section>
      <Section title="Change your password">
        <div className="max-w-sm">
          <PasswordForm />
        </div>
      </Section>
    </div>
  );
}
