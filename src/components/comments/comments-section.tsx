"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Bot,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  MessageSquarePlus,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { AttachmentList } from "@/components/attachments/attachment-list";
import { FileButton, uploadFiles } from "@/components/attachments/upload";
import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { type CommentDoc, plainText, textComment } from "@/lib/comment-doc";
import {
  type CommentSort,
  countVisibleComments,
  groupCommentThreads,
} from "@/lib/comment-threads";
import { formatDateTime } from "@/lib/dates";
import type { AttachmentDto, CardPageDto, CommentDto } from "@/lib/domain";
import { managesAccounts, type StaffRole } from "@/lib/roles";
import { useUnsavedWarning } from "@/lib/unsaved";
import { cn } from "@/lib/utils";

import { LazyCommentEditor } from "./lazy-editor";
import { RichText } from "./rich-text";
import { SourceLinks } from "./source-links";

/** Collapse earlier replies when a thread grows beyond this many replies. */
const COLLAPSE_THRESHOLD = 3;
const RECENT_REPLIES = 2;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

function AuthorAvatar({
  name,
  authorType,
  deleted,
  small,
}: {
  name: string;
  authorType: "staff" | "ai" | "erp";
  deleted?: boolean;
  small?: boolean;
}) {
  return (
    <Avatar size={small ? "sm" : "default"} aria-hidden="true">
      <AvatarFallback
        className={cn(
          "font-semibold",
          small ? "text-[11px]" : "text-xs",
          deleted
            ? "bg-muted text-muted-foreground"
            : authorType === "ai"
              ? "bg-primary text-primary-foreground"
              : small
                ? "bg-secondary text-secondary-foreground"
                : "bg-primary/15 text-primary",
        )}
      >
        {deleted ? "—" : authorType === "ai" ? <Bot className={small ? "size-3.5" : "size-4"} /> : initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

type ActiveComposer =
  | { mode: "new" }
  | { mode: "reply"; rootId: string; target: CommentDto }
  | { mode: "edit"; commentId: string }
  | null;

function hasSubstantiveContent(doc: object | null, initialContent?: CommentDoc | null): boolean {
  if (doc === null) return false;
  if (!initialContent) return true;
  return plainText(doc as CommentDoc).trim() !== plainText(initialContent).trim();
}

function Composer({
  card,
  parentId,
  replyingToName,
  initialContent,
  compact,
  onSaved,
  onClose,
}: {
  card: CardPageDto;
  parentId?: string;
  replyingToName?: string;
  initialContent?: CommentDoc | null;
  compact?: boolean;
  onSaved?: (commentId: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [doc, setDoc] = useState<object | null>(initialContent ?? null);
  const [files, setFiles] = useState<File[]>([]);
  const ready = hasSubstantiveContent(doc, initialContent);
  useUnsavedWarning(ready || files.length > 0);

  const save = useMutation({
    mutationFn: async () => {
      const { id } = await api<{ id: string }>(`/tasks/${card.task.id}/comments`, {
        method: "POST",
        body: { body: doc, ...(parentId ? { parentId } : {}) },
      });
      const failed = await uploadFiles(card.task.id, files, id);
      return { id, failed };
    },
    meta: { success: parentId ? "Reply saved" : "Comment saved" },
    onSuccess: async ({ id, failed }) => {
      // The comment itself is saved, so say which files did not go with it.
      for (const reason of failed) toast.error(reason);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved?.(id);
      onClose();
    },
  });

  const submitIfReady = () => {
    if (ready && !save.isPending) save.mutate();
  };

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        submitIfReady();
      }}
    >
      <p className="text-xs text-muted-foreground">
        {replyingToName
          ? `Replying to ${replyingToName} · Staff only, never shared with the client.`
          : "Staff only. Everyone who can see this card can read it. Never part of what a client hears."}
      </p>
      <LazyCommentEditor
        people={card.mentionable}
        initialContent={initialContent}
        label={parentId ? "Reply" : "Comment"}
        compact={compact}
        onChange={(next) => {
          save.reset();
          setDoc(next);
        }}
        onSubmit={submitIfReady}
      />
      {files.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {files.map((file, index) => (
            <li key={`${index}-${file.name}`} className="flex items-center gap-2">
              <span className="wrap-anywhere">
                {file.name} <span className="text-muted-foreground">({formatBytes(file.size)})</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Leave out ${file.name}`}
                onClick={() => setFiles((was) => was.filter((_, place) => place !== index))}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FormError error={save.error} />
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={save.isPending} disabled={!ready}>
          {parentId ? "Reply" : "Save comment"}
        </SubmitButton>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <FileButton
          label="Attach files"
          variant="ghost"
          onChoose={(chosen) => setFiles((was) => [...was, ...chosen])}
        />
      </div>
    </form>
  );
}

function EditComposer({
  card,
  comment,
  onClose,
}: {
  card: CardPageDto;
  comment: CommentDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [doc, setDoc] = useState<object | null>(comment.body);
  useUnsavedWarning(doc !== null && doc !== comment.body);

  const save = useMutation({
    mutationFn: () =>
      api(`/comments/${comment.id}`, {
        method: "PATCH",
        body: { body: doc },
      }),
    meta: { success: "Comment updated" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    },
  });

  const submitIfReady = () => {
    if (doc !== null && !save.isPending) save.mutate();
  };

  return (
    <form
      className="mt-1 flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        submitIfReady();
      }}
    >
      <LazyCommentEditor
        people={card.mentionable}
        initialContent={comment.body}
        label="Edit comment"
        compact
        onChange={(next) => {
          save.reset();
          setDoc(next);
        }}
        onSubmit={submitIfReady}
      />
      <FormError error={save.error} />
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={save.isPending} disabled={doc === null}>
          Save changes
        </SubmitButton>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function CommentItem({
  card,
  comment,
  files,
  timeZone,
  viewerRole,
  isReply,
  replyCount,
  editing,
  highlighted,
  onReply,
  onEdit,
  onCloseEdit,
}: {
  card: CardPageDto;
  comment: CommentDto;
  files: AttachmentDto[];
  timeZone: string;
  viewerRole: StaffRole;
  isReply: boolean;
  replyCount: number;
  editing: boolean;
  highlighted: boolean;
  onReply: () => void;
  onEdit: () => void;
  onCloseEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api(`/comments/${comment.id}`, { method: "DELETE" }),
    meta: { success: "Comment deleted" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const when = formatDateTime(comment.at, timeZone);

  return (
    <div
      id={`comment-${comment.id}`}
      className={cn(
        "flex items-start gap-2.5 rounded-lg transition-colors",
        highlighted && "bg-accent/50 p-2 -mx-2",
      )}
    >
      <AuthorAvatar
        name={comment.authorName}
        authorType={comment.authorType}
        deleted={comment.deleted}
        small={isReply}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {comment.deleted ? (
            <span className="text-sm italic text-muted-foreground">Deleted comment</span>
          ) : (
            <span className="text-sm font-semibold">{comment.authorName}</span>
          )}
          {comment.authorType === "erp" && !comment.deleted && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
              ERP
            </Badge>
          )}
          {comment.authorType === "ai" && !comment.deleted && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
              AI
            </Badge>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">{when}</span>
          {comment.editedAt && !comment.deleted && (
            <span
              className="text-xs text-muted-foreground"
              title={`Edited ${formatDateTime(comment.editedAt, timeZone)}`}
            >
              · Edited
            </span>
          )}
          {!isReply && replyCount > 0 && (
            <Badge variant="secondary" className="text-[11px] font-normal">
              {replyCount} {replyCount === 1 ? "reply" : "replies"}
            </Badge>
          )}
        </div>

        {comment.deleted ? (
          <p className="text-sm italic text-muted-foreground">This comment was deleted.</p>
        ) : editing ? (
          <EditComposer card={card} comment={comment} onClose={onCloseEdit} />
        ) : (
          <>
            <RichText doc={comment.body} />
            <SourceLinks
              projectId={card.project.id}
              sources={comment.sources}
              linked={managesAccounts(viewerRole)}
            />
            {files.length > 0 && <AttachmentList files={files} timeZone={timeZone} card={card} />}
          </>
        )}

        {!editing && !comment.deleted && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onReply}
            >
              <CornerDownRight className="size-3" aria-hidden="true" />
              Reply
            </Button>
            {comment.canEdit && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={onEdit}
              >
                <Pencil className="size-3" aria-hidden="true" />
                Edit
              </Button>
            )}
            {comment.canDelete && (
              <ConfirmButton
                variant="ghost"
                size="xs"
                className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                aria-label={`Delete the comment by ${comment.authorName}, ${when}`}
                disabled={remove.isPending}
                title="Delete this comment?"
                description={
                  replyCount > 0
                    ? "Its text and any attached files will be removed while keeping the replies below it visible."
                    : "It is removed for everyone, with any files added with it, and cannot be brought back."
                }
                confirm="Delete comment"
                onConfirm={() => remove.mutate()}
              >
                <Trash2 className="size-3" aria-hidden="true" />
                Delete
              </ConfirmButton>
            )}
          </div>
        )}
        <FormError error={remove.error} />
      </div>
    </div>
  );
}

function QuickAddBar({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:border-input hover:bg-muted/50 hover:text-foreground"
    >
      Add a comment…
    </button>
  );
}

export function CommentsSection({
  card,
  viewerId,
  viewerRole,
  onDirtyChange,
}: {
  card: CardPageDto;
  viewerId: string;
  viewerRole: StaffRole;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [sort, setSort] = useState<CommentSort>("oldest");
  const [active, setActive] = useState<ActiveComposer>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  useEffect(() => {
    onDirtyChange?.(active !== null);
  }, [active, onDirtyChange]);

  const threads = useMemo(() => groupCommentThreads(card.comments, sort), [card.comments, sort]);
  const visibleCount = useMemo(() => countVisibleComments(card.comments), [card.comments]);
  const filesByComment = useMemo(() => {
    const map = new Map<string, AttachmentDto[]>();
    for (const file of card.attachments) {
      if (!file.commentId) continue;
      const list = map.get(file.commentId) ?? [];
      list.push(file);
      map.set(file.commentId, list);
    }
    return map;
  }, [card.attachments]);

  useEffect(() => {
    const focusHash = () => {
      const match = window.location.hash.match(/^#comment-([0-9a-f-]+)$/i);
      if (!match) return;
      const targetId = match[1];
      const comment = card.comments.find((c) => c.id === targetId);
      if (!comment) return;
      if (comment.parentId) {
        setExpanded((was) => {
          if (was.has(comment.parentId!)) return was;
          const next = new Set(was);
          next.add(comment.parentId!);
          return next;
        });
      }
      setHighlightedId(targetId);
      requestAnimationFrame(() => {
        document.getElementById(`comment-${targetId}`)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
    };
    focusHash();
    window.addEventListener("hashchange", focusHash);
    return () => window.removeEventListener("hashchange", focusHash);
  }, [card.comments]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  const replySeed = (target: CommentDto): CommentDoc | null => {
    if (!target.parentId || target.deleted) return null;
    if (target.authorId === viewerId) return null;
    if (!card.mentionable.some((person) => person.id === target.authorId)) return null;
    return textComment([
      { type: "mention", attrs: { id: target.authorId, label: target.authorName } },
      { type: "text", text: " " },
    ]);
  };

  const expandThread = (rootId: string) => {
    setExpanded((was) => {
      if (was.has(rootId)) return was;
      const next = new Set(was);
      next.add(rootId);
      return next;
    });
  };

  const toggleExpand = (rootId: string) => {
    setExpanded((was) => {
      const next = new Set(was);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  };

  const showNewComposer = active?.mode === "new";

  return (
    <Section
      title={visibleCount > 0 ? `Comments (${visibleCount})` : "Comments"}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {threads.length >= 2 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSort((was) => (was === "oldest" ? "newest" : "oldest"))}
            >
              <ArrowUpDown data-icon="inline-start" aria-hidden="true" />
              {sort === "oldest" ? "Oldest first" : "Newest first"}
            </Button>
          )}
          {!showNewComposer && (
            <Button variant="outline" size="sm" onClick={() => setActive({ mode: "new" })}>
              <MessageSquarePlus data-icon="inline-start" aria-hidden="true" />
              Add a comment
            </Button>
          )}
        </div>
      }
    >
      {sort === "newest" &&
        (showNewComposer ? (
          <Composer card={card} onClose={() => setActive(null)} />
        ) : (
          <QuickAddBar onClick={() => setActive({ mode: "new" })} />
        ))}

      {threads.length === 0 ? (
        !showNewComposer && (
          <Empty className="border bg-card py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquarePlus aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No comments yet</EmptyTitle>
              <EmptyDescription>
                Start a thread with your team about this card.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      ) : (
        <ol className="divide-y">
          {threads.map(({ root, replies }) => {
            const isReplyingHere = active?.mode === "reply" && active.rootId === root.id;
            const isCollapsible = replies.length > COLLAPSE_THRESHOLD;
            const isExpanded = expanded.has(root.id);
            const shownReplies =
              isCollapsible && !isExpanded ? replies.slice(-RECENT_REPLIES) : replies;
            const hiddenCount = replies.length - shownReplies.length;

            return (
              <li key={root.id} className="py-4 first:pt-0 last:pb-0">
                <CommentItem
                  card={card}
                  comment={root}
                  files={filesByComment.get(root.id) ?? []}
                  timeZone={card.timeZone}
                  viewerRole={viewerRole}
                  isReply={false}
                  replyCount={replies.length}
                  editing={active?.mode === "edit" && active.commentId === root.id}
                  highlighted={highlightedId === root.id}
                  onReply={() => setActive({ mode: "reply", rootId: root.id, target: root })}
                  onEdit={() => setActive({ mode: "edit", commentId: root.id })}
                  onCloseEdit={() => setActive(null)}
                />

                {(replies.length > 0 || isReplyingHere) && (
                  <div className="mt-3 ml-3.5 flex flex-col gap-3 border-l-2 border-border pl-4 sm:ml-4 sm:pl-5">
                    {isCollapsible && (
                      <div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => toggleExpand(root.id)}
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="size-3.5" aria-hidden="true" />
                              Hide earlier replies
                            </>
                          ) : (
                            <>
                              <ChevronDown className="size-3.5" aria-hidden="true" />
                              Show {hiddenCount} earlier {hiddenCount === 1 ? "reply" : "replies"}
                            </>
                          )}
                        </Button>
                      </div>
                    )}

                    {shownReplies.length > 0 && (
                      <ol className="flex flex-col gap-3">
                        {shownReplies.map((reply) => (
                          <li key={reply.id}>
                            <CommentItem
                              card={card}
                              comment={reply}
                              files={filesByComment.get(reply.id) ?? []}
                              timeZone={card.timeZone}
                              viewerRole={viewerRole}
                              isReply
                              replyCount={0}
                              editing={active?.mode === "edit" && active.commentId === reply.id}
                              highlighted={highlightedId === reply.id}
                              onReply={() =>
                                setActive({ mode: "reply", rootId: root.id, target: reply })
                              }
                              onEdit={() => setActive({ mode: "edit", commentId: reply.id })}
                              onCloseEdit={() => setActive(null)}
                            />
                          </li>
                        ))}
                      </ol>
                    )}

                    {isReplyingHere && active?.mode === "reply" && (
                      <div className="rounded-lg border bg-muted/20 p-3">
                        <Composer
                          key={active.target.id}
                          card={card}
                          parentId={root.id}
                          replyingToName={
                            active.target.deleted ? undefined : active.target.authorName
                          }
                          initialContent={replySeed(active.target)}
                          compact
                          onSaved={() => expandThread(root.id)}
                          onClose={() => setActive(null)}
                        />
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {sort === "oldest" &&
        (showNewComposer ? (
          <Composer card={card} onClose={() => setActive(null)} />
        ) : (
          <QuickAddBar onClick={() => setActive({ mode: "new" })} />
        ))}
    </Section>
  );
}
