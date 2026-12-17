"use client";

import { useEffect, useState } from "react";

import { ProblemBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { CHECK_RESULT_LABELS, type CallReport } from "@/lib/call-review";

/** What was written up after a welcome call. */
export function CallReportView({ report }: { report: CallReport }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="font-semibold">Quality checks</h3>
        {report.shortVersion && <p>Only the short version of the call was done.</p>}
        <ul className="flex flex-col gap-2">
          {report.checks.map((check) => (
            <li key={check.key} className="flex flex-col items-start gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                {check.label}
                {check.result === "fail" ? (
                  <ProblemBadge>{CHECK_RESULT_LABELS.fail}</ProblemBadge>
                ) : (
                  <ToneBadge tone={check.result === "pass" ? "done" : "idle"}>
                    {CHECK_RESULT_LABELS[check.result]}
                  </ToneBadge>
                )}
              </span>
              {check.detail && (
                <span className="text-xs wrap-anywhere text-muted-foreground">{check.detail}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col items-start gap-2 text-sm">
        <h3 className="font-semibold">Summary draft for the client</h3>
        <p className="text-muted-foreground">Nothing is sent. Check it, then send it yourself.</p>
        <p className="w-full rounded-md border p-3 wrap-anywhere whitespace-pre-wrap">
          {report.summaryDraft}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(report.summaryDraft);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copied" : "Copy draft"}
        </Button>
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="font-semibold">Digest for the team</h3>
        <p className="wrap-anywhere whitespace-pre-wrap">{report.digest}</p>
      </section>
    </>
  );
}
