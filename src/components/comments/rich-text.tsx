// Draws a stored comment. Everything is built element by element from the known
// parts, so nothing written in a comment can be run as markup.
import type { BlockNode, CommentDoc, InlineNode } from "@/lib/comment-doc";

/** Lists lose their markers to the base styles, so the text areas give them back. */
export const RICH_TEXT =
  "wrap-anywhere [&_p]:min-h-[1lh] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5";

export const MENTION = "rounded-sm bg-accent px-1 font-medium text-accent-foreground";

function Inline({ node }: { node: InlineNode }) {
  if (node.type === "hardBreak") return <br />;
  if (node.type === "mention") return <span className={MENTION}>@{node.attrs.label}</span>;
  return (node.marks ?? []).reduce<React.ReactNode>((text, mark) => {
    if (mark.type === "bold") return <strong>{text}</strong>;
    if (mark.type === "italic") return <em>{text}</em>;
    return <u>{text}</u>;
  }, node.text);
}

// The parts of a saved comment never move, so their place in it identifies them.
function Block({ node }: { node: BlockNode }) {
  if (node.type === "paragraph") {
    return (
      <p>
        {node.content?.map((child, index) => <Inline key={index} node={child} />)}
      </p>
    );
  }
  const List = node.type === "bulletList" ? "ul" : "ol";
  return (
    <List>
      {node.content.map((item, index) => (
        <li key={index}>
          {item.content.map((child, place) => <Block key={place} node={child} />)}
        </li>
      ))}
    </List>
  );
}

export function RichText({ doc }: { doc: CommentDoc }) {
  return (
    <div className={RICH_TEXT}>
      {doc.content.map((node, index) => <Block key={index} node={node} />)}
    </div>
  );
}
