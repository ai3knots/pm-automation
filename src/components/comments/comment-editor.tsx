"use client";

import { Mention } from "@tiptap/extension-mention";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { AtSign, Bold, Italic, List, ListOrdered, Underline } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { CommentDoc } from "@/lib/comment-doc";
import type { PersonRef } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { MENTION, RICH_TEXT } from "./rich-text";

type Picker = { items: PersonRef[]; choose: (person: PersonRef) => void };

function Tool({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      // Keeps the cursor and selection where they are.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/**
 * The box a comment is written in: bold, italic, underline, lists and @mentions.
 * The people offered are those who may read the card.
 */
export function CommentEditor({
  people,
  initialContent,
  label = "Comment",
  compact = false,
  enableMentions = true,
  onChange,
  onSubmit,
}: {
  people: PersonRef[];
  initialContent?: CommentDoc | null;
  label?: string;
  compact?: boolean;
  enableMentions?: boolean;
  /** The document as it stands, or null while there is nothing in it. */
  onChange: (doc: object | null) => void;
  /** Fired on Ctrl+Enter / Cmd+Enter when the mention picker is closed. */
  onSubmit?: () => void;
}) {
  const [picker, setPicker] = useState<Picker | null>(null);
  const [at, setAt] = useState(0);
  const keys = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const pickerRef = useRef<Picker | null>(null);
  const peopleRef = useRef(people);
  const onSubmitRef = useRef(onSubmit);

  useEffect(() => {
    pickerRef.current = picker;
  }, [picker]);

  useEffect(() => {
    peopleRef.current = people;
  }, [people]);

  useEffect(() => {
    onSubmitRef.current = onSubmit;
  }, [onSubmit]);

  const finePointer =
    typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

  const editor = useEditor({
    // The page is first drawn on the server, which has no editor.
    immediatelyRender: false,
    autofocus: finePointer ? "end" : false,
    content: initialContent ?? undefined,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        link: false,
        strike: false,
      }),
      ...(enableMentions
        ? [
            Mention.configure({
              HTMLAttributes: { class: MENTION },
              suggestion: {
                items: ({ query }) =>
                  people
                    .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
                    .slice(0, 8),
                render: () => {
                  const show = (props: {
                    items: PersonRef[];
                    command: (attrs: { id: string; label: string }) => void;
                  }) => {
                    setAt(0);
                    setPicker({
                      items: props.items,
                      choose: (person) => props.command({ id: person.id, label: person.name }),
                    });
                  };
                  return {
                    onStart: show,
                    onUpdate: show,
                    onKeyDown: ({ event }) => keys.current(event),
                    onExit: () => setPicker(null),
                  };
                },
              },
            }),
          ]
        : []),
    ],
    editorProps: {
      attributes: {
        class: cn(compact ? "min-h-16" : "min-h-24", "px-3 py-2 outline-none", RICH_TEXT),
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
      },
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !pickerRef.current) {
          if (onSubmitRef.current) {
            event.preventDefault();
            onSubmitRef.current();
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? null : editor.getJSON()),
  });

  useEffect(() => {
    keys.current = (event) => {
      if (!picker) return false;
      if (event.key === "Escape") {
        setPicker(null);
        return true;
      }
      if (picker.items.length === 0) return false;
      const count = picker.items.length;
      if (event.key === "ArrowDown") setAt((was) => (was + 1) % count);
      else if (event.key === "ArrowUp") setAt((was) => (was + count - 1) % count);
      else if (event.key === "Enter" || event.key === "Tab") picker.choose(picker.items[at]);
      else return false;
      return true;
    };
  }, [picker, at]);

  const on = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor?.isActive("bold") ?? false,
      italic: editor?.isActive("italic") ?? false,
      underline: editor?.isActive("underline") ?? false,
      bullets: editor?.isActive("bulletList") ?? false,
      numbers: editor?.isActive("orderedList") ?? false,
    }),
  });
  const run = () => editor?.chain().focus();

  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-lg border border-input bg-card focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <div
          role="toolbar"
          aria-label="Formatting"
          className="flex flex-wrap items-center gap-0.5 border-b p-1"
        >
          <Tool label="Bold" active={on?.bold} onClick={() => run()?.toggleBold().run()}>
            <Bold aria-hidden="true" />
          </Tool>
          <Tool label="Italic" active={on?.italic} onClick={() => run()?.toggleItalic().run()}>
            <Italic aria-hidden="true" />
          </Tool>
          <Tool label="Underline" active={on?.underline} onClick={() => run()?.toggleUnderline().run()}>
            <Underline aria-hidden="true" />
          </Tool>
          <Tool label="Bulleted list" active={on?.bullets} onClick={() => run()?.toggleBulletList().run()}>
            <List aria-hidden="true" />
          </Tool>
          <Tool label="Numbered list" active={on?.numbers} onClick={() => run()?.toggleOrderedList().run()}>
            <ListOrdered aria-hidden="true" />
          </Tool>
          {enableMentions && (
            <Tool
              label="Mention someone"
              onClick={() => {
                if (!editor) return;
                const { $from } = editor.state.selection;
                const before = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
                // A mention starts only after a space.
                run()?.insertContent(before && !before.endsWith(" ") ? " @" : "@").run();
              }}
            >
              <AtSign aria-hidden="true" />
            </Tool>
          )}
          {onSubmit && (
            <span className="ml-auto hidden px-2 text-xs text-muted-foreground sm:inline">
              ⌘/Ctrl+Enter to send
            </span>
          )}
        </div>
        <EditorContent editor={editor} />
      </div>
      {picker && (
        <div className="max-w-sm rounded-lg border bg-popover p-1 text-sm shadow-md">
          {picker.items.length === 0 ? (
            <p className="px-2 py-1.5 text-muted-foreground">No one who can see this card matches.</p>
          ) : (
            <ul role="listbox" aria-label="People to mention">
              {picker.items.map((person, index) => (
                <li key={person.id} role="option" aria-selected={index === at}>
                  <button
                    type="button"
                    tabIndex={-1}
                    className={cn(
                      "w-full rounded-md px-2 py-1.5 text-left",
                      index === at && "bg-accent text-accent-foreground",
                    )}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setAt(index)}
                    onClick={() => picker.choose(person)}
                  >
                    {person.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
