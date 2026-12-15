import type { CommentDto } from "./domain";

export type CommentThread = { root: CommentDto; replies: CommentDto[] };
export type CommentSort = "oldest" | "newest";

/**
 * Groups flat chronological comments into single-level Jira-style threads.
 * Top-level threads follow `sort`, while replies within a thread always stay chronological.
 */
export function groupCommentThreads(
  comments: CommentDto[],
  sort: CommentSort = "oldest",
): CommentThread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const repliesByRoot = new Map<string, CommentDto[]>();
  const roots: CommentDto[] = [];

  for (const comment of comments) {
    if (comment.parentId && byId.has(comment.parentId)) {
      const list = repliesByRoot.get(comment.parentId) ?? [];
      list.push(comment);
      repliesByRoot.set(comment.parentId, list);
    } else {
      roots.push(comment);
    }
  }

  const orderedRoots = sort === "newest" ? [...roots].reverse() : roots;
  return orderedRoots.map((root) => ({
    root,
    replies: repliesByRoot.get(root.id) ?? [],
  }));
}

/** Counts non-deleted comments (including replies, excluding deleted tombstones). */
export function countVisibleComments(comments: CommentDto[]): number {
  let count = 0;
  for (const comment of comments) {
    if (!comment.deleted) count++;
  }
  return count;
}
