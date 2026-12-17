"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ProposalDto } from "@/lib/agent";
import { api } from "@/lib/api";

type Decision = "approve" | "reject";

/**
 * Approves or rejects every suggestion in a group, one at a time through the same
 * decision as a single one, so each is checked and recorded on its own.
 */
export function BulkDecide({ proposals, from }: { proposals: ProposalDto[]; from: string }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<Decision | null>(null);
  const decide = useMutation({
    mutationFn: async (decision: Decision) => {
      const failed: string[] = [];
      for (const proposal of proposals) {
        try {
          await api(`/agent-proposals/${proposal.id}`, { method: "PATCH", body: { decision } });
        } catch (error) {
          failed.push(`${proposal.title}: ${(error as Error).message}`);
        }
      }
      return { decision, done: proposals.length - failed.length, failed };
    },
    onSuccess: ({ decision, done, failed }) => {
      const did = decision === "approve" ? "Approved" : "Rejected";
      if (failed.length === 0) toast.success(`${did} ${done} ${done === 1 ? "suggestion" : "suggestions"}`);
      else
        toast.error(`${did} ${done} of ${done + failed.length}. Not done: ${failed.join("; ")}`, {
          duration: 15_000,
        });
    },
    // An approval can change a project, a brief, a client, or an email.
    onSettled: () => {
      for (const key of [["agent"], ["projects"], ["clients"], ["emails"]]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={decide.isPending} onClick={() => setAsking("approve")}>
          {decide.isPending && decide.variables === "approve" && (
            <Spinner data-icon="inline-start" aria-hidden="true" />
          )}
          Approve all
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={decide.isPending}
          onClick={() => setAsking("reject")}
        >
          {decide.isPending && decide.variables === "reject" && (
            <Spinner data-icon="inline-start" aria-hidden="true" />
          )}
          Reject all
        </Button>
      </div>
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "approve" ? "Approve" : "Reject"} all {proposals.length} suggestions {from}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "approve"
                ? "Each one is carried out in your name, as if you approved it on its own. Client updates go on the timeline as safe to tell the client."
                : "None of these is carried out."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-64 list-disc overflow-y-auto pl-5 text-sm">
            {proposals.map((proposal) => (
              <li key={proposal.id} className="wrap-anywhere">
                {proposal.title} ({proposal.bookTitle})
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (asking) decide.mutate(asking);
                setAsking(null);
              }}
            >
              {asking === "approve" ? "Approve all" : "Reject all"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
