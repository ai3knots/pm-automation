"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";

import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { BriefType } from "@/lib/intake";
import type { FormResponseDto } from "@/lib/intake-types";

type Answers = FormResponseDto["answers"];

function AnswerList({ answers }: { answers: Answers }) {
  return (
    <dl className="flex flex-col gap-3 text-sm">
      {answers.map(({ question, values }, index) => (
        <div key={index}>
          <dt className="text-muted-foreground">{question}</dt>
          {values.map((value, i) => {
            // An uploaded file is given as its name and its Drive link.
            const [name, link] = value.split(/ (?=https:\/\/drive\.google\.com\/)/);
            return (
              <dd key={i} className="break-words whitespace-pre-wrap">
                {link ? (
                  <a className="underline" href={link} target="_blank" rel="noreferrer">
                    {name}
                  </a>
                ) : (
                  value
                )}
              </dd>
            );
          })}
        </div>
      ))}
    </dl>
  );
}

function Private({ projectId, response }: { projectId: string; response: FormResponseDto }) {
  const open = useMutation({
    mutationFn: () =>
      api<{ answers: Answers }>(`/projects/${projectId}/form-responses/${response.id}/private`, {
        method: "POST",
        body: {},
      }),
    // Not kept in the browser after leaving the page.
    gcTime: 0,
  });

  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      <p>
        Kept encrypted: {response.privateQuestions.join(", ")}.{" "}
        {response.canOpen
          ? "Each viewing is recorded on the timeline."
          : "Only the project manager and admins can see them."}
      </p>
      {open.data ? (
        <>
          <AnswerList answers={open.data.answers} />
          <Button variant="outline" size="sm" onClick={() => open.reset()}>
            Hide private details
          </Button>
        </>
      ) : (
        response.canOpen && (
          <Button variant="outline" size="sm" disabled={open.isPending} onClick={() => open.mutate()}>
            Show private details
          </Button>
        )
      )}
      <FormError error={open.error} />
    </div>
  );
}

/** What the client submitted on the Google Form, as they typed it. */
export function FormResponsePanel({ projectId, type }: { projectId: string; type: BriefType }) {
  const responses = useQuery({
    queryKey: ["projects", projectId, "form-responses"],
    queryFn: () => api<FormResponseDto[]>(`/projects/${projectId}/form-responses`),
  });
  // Newest first. An earlier submission has been written over in the brief.
  const response = responses.data?.find((r) => r.type === type);
  if (!response) return <FormError error={responses.error} />;

  return (
    <Section title={`Google Form received ${formatDate(response.submittedAt.slice(0, 10))}`}>
      <div className="flex flex-col gap-4">
        {response.unread.length > 0 && (
          <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Unread form answers</AlertTitle>
            <AlertDescription>
              Please check these. The form answer could not be put into the brief:{" "}
              {response.unread.join("; ")}.
            </AlertDescription>
          </Alert>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer">Everything as the client submitted it</summary>
          <div className="pt-3">
            <AnswerList answers={response.answers} />
          </div>
        </details>
        {response.privateQuestions.length > 0 && (
          <Private projectId={projectId} response={response} />
        )}
      </div>
    </Section>
  );
}
