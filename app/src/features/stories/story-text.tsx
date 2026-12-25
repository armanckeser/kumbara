// The small markdown a story's prose uses: paragraphs, "- " bullets, **bold**, [links](kumbara://…) and
// [[mark:key]]phrases[[/mark]] that light up `key` in the frame's charts while the reader touches them.

import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { resolveStoryLink } from "../../../domain/story";

const INLINE = /\*\*([^*]+)\*\*|\[\[mark:([^\]]+)\]\]([\s\S]*?)\[\[\/mark\]\]|\[([^\]]+)\]\(([^)\s]+)\)/g;

export const storyHref = (href: string): string | null => {
  const resolved = resolveStoryLink(href);
  if (resolved === null) return /^https?:\/\//.test(href) ? href : null;
  const query = new URLSearchParams(resolved.search).toString();
  return query === "" ? resolved.to : `${resolved.to}?${query}`;
};

export function useOpenStoryLink(): (href: string) => void {
  const router = useRouter();
  return (href: string) => {
    const target = storyHref(href);
    if (target === null) return;
    if (/^https?:\/\//.test(target)) window.open(target, "_blank", "noopener");
    else router.history.push(target);
  };
}

/** One line of story prose: a headline, a chart title, or a paragraph's text. */
export function Inline({ text, onMark }: { text: string; onMark: (key: string | null) => void }) {
  const open = useOpenStoryLink();
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    const [, bold, markKey, markText, linkText, href] = match;
    if (bold !== undefined) parts.push(<strong key={index} className="font-semibold text-text-primary">{bold}</strong>);
    else if (markKey !== undefined) {
      parts.push(
        <span
          key={index}
          className="cursor-pointer rounded-sm bg-primary/15 px-0.5 text-text-primary underline decoration-primary decoration-2 underline-offset-4"
          onMouseEnter={() => onMark(markKey)}
          onMouseLeave={() => onMark(null)}
          onClick={() => onMark(markKey)}
        >
          {markText}
        </span>,
      );
    } else if (linkText !== undefined && href !== undefined) {
      const target = storyHref(href);
      parts.push(
        target === null ? (
          <span key={index}>{linkText}</span>
        ) : (
          <a
            key={index}
            href={target}
            onClick={(event) => {
              event.preventDefault();
              open(href);
            }}
            className="text-text-primary underline decoration-text-muted underline-offset-4 hover:decoration-primary"
          >
            {linkText}
          </a>
        ),
      );
    }
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function StoryText({ markdown, onMark, className }: { markdown: string; onMark: (key: string | null) => void; className?: string }) {
  const paragraphs = markdown.trim().split(/\n\s*\n/);
  return (
    <div className={className ?? "flex flex-col gap-3 text-base leading-relaxed text-text-secondary"}>
      {paragraphs.map((paragraph, index) => {
        const lines = paragraph.split("\n");
        if (lines.every((line) => /^\s*[-*] /.test(line))) {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {lines.map((line, row) => (
                <li key={row}>
                  <Inline text={line.replace(/^\s*[-*] /, "")} onMark={onMark} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index}>
            <Inline text={paragraph.replace(/\n/g, " ")} onMark={onMark} />
          </p>
        );
      })}
    </div>
  );
}
