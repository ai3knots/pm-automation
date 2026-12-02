import type { Metadata } from "next";
import { requireStaff } from "@/auth/session";
import { MyWorkView } from "@/components/my-work/my-work-view";
import { getDb } from "@/db";
import { getMyWork } from "@/server/my-work";

export const metadata: Metadata = { title: "My work" };

export default async function MyWorkPage() {
  const staff = await requireStaff();
  return <MyWorkView initialWork={await getMyWork(getDb(), staff)} />;
}
