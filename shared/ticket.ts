import { z } from "zod";

/** The sections that let a reader judge an item without the chat or the rest of the plan. */
export const BRIEF_HEADINGS = ["Summary", "Background", "Effect", "Assumptions"] as const;
export const MAX_MOCKUPS = 6;
const MAX_BODY_LENGTH = 50_000;
const MAX_MOCKUP_LENGTH = 200_000;

export const mockupNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}\.html$/);

export const mockupSchema = z.object({
  name: mockupNameSchema,
  html: z.string().trim().min(1).max(MAX_MOCKUP_LENGTH),
});

export const ticketDraftSchema = z.object({
  /** Markdown. A line such as `![Empty state](empty.html)` places a mockup. */
  body: z.string().trim().min(1).max(MAX_BODY_LENGTH),
  mockups: z.array(mockupSchema).max(MAX_MOCKUPS),
});

export const ticketSchema = z.object({
  body: z.string(),
  mockups: z.array(z.object({ name: mockupNameSchema, html: z.string() })),
  /** Identifies this exact content. */
  revision: z.string(),
});

export type Mockup = z.infer<typeof mockupSchema>;
export type TicketDraft = z.infer<typeof ticketDraftSchema>;
export type Ticket = z.infer<typeof ticketSchema>;

export type Block =
  | { readonly type: "markdown"; readonly text: string }
  | { readonly type: "mockup"; readonly title: string; readonly name: string };

export interface Section {
  /** Null for text before the first heading. */
  readonly heading: string | null;
  readonly blocks: readonly Block[];
}

const HEADING_LINE = /^## +(.+?) *#* *$/;
const MOCKUP_LINE = /^ {0,3}!\[([^\]]*)\]\(([a-z0-9][a-z0-9-]{0,59}\.html)\) *$/;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function sectionsOf(body: string): Section[] {
  const sections: { heading: string | null; blocks: Block[] }[] = [{ heading: null, blocks: [] }];
  let text: string[] = [];
  let fence: string | null = null;
  const endText = () => {
    const joined = text.join("\n").trim();
    if (joined !== "") sections.at(-1)!.blocks.push({ type: "markdown", text: joined });
    text = [];
  };
  for (const line of body.split("\n")) {
    const [, marker, info] = FENCE_LINE.exec(line) ?? [];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker.startsWith(fence) && info.trim() === "") fence = null;
      text.push(line);
      continue;
    }
    const heading = fence === null ? HEADING_LINE.exec(line) : null;
    const mockup = fence === null ? MOCKUP_LINE.exec(line) : null;
    if (heading) {
      endText();
      sections.push({ heading: heading[1], blocks: [] });
    } else if (mockup) {
      endText();
      sections.at(-1)!.blocks.push({ type: "mockup", title: mockup[1], name: mockup[2] });
    } else {
      text.push(line);
    }
  }
  endText();
  return sections.filter((section) => section.heading !== null || section.blocks.length > 0);
}

/** A mockup or a diagram is always part of what the user judges first. */
export function isBrief(section: Section): boolean {
  return (
    section.heading === null ||
    BRIEF_HEADINGS.some((heading) => heading === section.heading) ||
    section.blocks.some((block) => block.type === "mockup" || /^ {0,3}(`{3,}|~{3,}) *mermaid/m.test(block.text))
  );
}

export function linkedMockups(body: string): string[] {
  const names = sectionsOf(body).flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block.type === "mockup" ? [block.name] : [])),
  );
  return [...new Set(names)];
}

/** Drops the mockups that the new text no longer links. */
export function withBody(ticket: TicketDraft | null, body: string): TicketDraft {
  const linked = linkedMockups(body);
  return { body, mockups: (ticket?.mockups ?? []).filter(({ name }) => linked.includes(name)) };
}
