import { BookOpen } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getStaff } from "@/auth/session";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getStaff()) redirect("/my-work");
  return (
    <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-sm overflow-hidden rounded-xl border border-t-4 border-t-ours bg-card">
        <div className="flex flex-col gap-6 p-6 sm:p-8">
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <BookOpen aria-hidden="true" className="size-5" />
              PM CRM
            </p>
            <h1 className="font-heading text-2xl font-semibold text-balance">Sign in</h1>
            <p className="text-sm text-muted-foreground text-pretty">
              Each book in production: what is due, who has the next move, and what the client
              approved.
            </p>
          </div>
          <LoginForm />
          <p className="text-sm text-muted-foreground">
            For staff. If you cannot sign in, ask an admin.
          </p>
        </div>
      </div>
    </main>
  );
}
