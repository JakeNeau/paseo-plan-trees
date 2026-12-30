import { HtmlFrame, Markdown } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { isBrief, type Section, sectionsOf, type TicketDraft } from "../shared/ticket.ts";
import { Button, fontSize, type Theme } from "./controls.tsx";
import { changedLines, type DiffLine } from "./diff.ts";

const MOCKUP_HEIGHT = { min: 120, max: 900 };

/** Shows what the user judges first, and the other sections on request. */
export function TicketBrief({ theme, ticket }: { theme: Theme; ticket: TicketDraft }) {
  const [expanded, setExpanded] = useState(false);
  const sections = sectionsOf(ticket.body);
  const shown = expanded ? sections : sections.filter(isBrief);
  return (
    <View style={{ gap: 8 }}>
      <Sections theme={theme} ticket={ticket} sections={shown} />
      {sections.every(isBrief) ? null : (
        <View style={{ flexDirection: "row" }}>
          <Button
            theme={theme}
            icon={expanded ? "ChevronUp" : "ChevronDown"}
            label={expanded ? "Show less" : "Full ticket"}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      )}
    </View>
  );
}

export function FullTicket({ theme, ticket }: { theme: Theme; ticket: TicketDraft }) {
  return <Sections theme={theme} ticket={ticket} sections={sectionsOf(ticket.body)} />;
}

function Sections({
  theme,
  ticket,
  sections,
}: {
  theme: Theme;
  ticket: TicketDraft;
  sections: readonly Section[];
}) {
  return (
    <View style={{ gap: 12 }}>
      {sections.map((section, index) => (
        <View key={`${index}-${section.heading}`} style={{ gap: 4 }}>
          {section.heading === null ? null : (
            <Text
              accessibilityRole="header"
              style={{
                color: theme.colors.foreground,
                fontSize: fontSize(theme, "base"),
                fontWeight: "600",
              }}
            >
              {section.heading}
            </Text>
          )}
          {section.blocks.map((block, position) =>
            block.type === "markdown" ? (
              <Markdown key={position}>{block.text}</Markdown>
            ) : (
              <MockupFrame
                key={position}
                theme={theme}
                title={block.title}
                html={ticket.mockups.find(({ name }) => name === block.name)?.html ?? null}
              />
            ),
          )}
        </View>
      ))}
    </View>
  );
}

function MockupFrame({ theme, title, html }: { theme: Theme; title: string; html: string | null }) {
  const { colors } = theme;
  const small = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 6, overflow: "hidden" }}>
      <Text style={{ ...small, paddingHorizontal: 8, paddingVertical: 4 }}>{title}</Text>
      {html === null ? (
        <Text style={{ ...small, color: colors.statusWarning, padding: 8 }}>
          This mockup file is missing.
        </Text>
      ) : (
        <HtmlFrame html={html} autoHeight={MOCKUP_HEIGHT} />
      )}
    </View>
  );
}

/** Compares the texts itself, so the user does not rely on the agent's description. */
export function TicketChanges({
  theme,
  before,
  after,
}: {
  theme: Theme;
  before: TicketDraft;
  after: TicketDraft;
}) {
  const [showingWhole, setShowingWhole] = useState(false);
  const { colors } = theme;
  const lines = changedLines(before.body, after.body);
  const htmlIn = (ticket: TicketDraft, name: string) =>
    ticket.mockups.find((mockup) => mockup.name === name)?.html ?? null;
  const names = [...new Set([...before.mockups, ...after.mockups].map(({ name }) => name))];
  const changed = names.filter((name) => htmlIn(before, name) !== htmlIn(after, name));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 2 }}>
        {lines.map((line, index) => (
          <ChangedLine key={index} theme={theme} line={line} />
        ))}
      </View>
      {changed.map((name) => {
        const [old, next] = [htmlIn(before, name), htmlIn(after, name)];
        return (
          <View key={name} style={{ gap: 6 }}>
            {old === null ? null : (
              <MockupFrame theme={theme} title={`${name}, ${next === null ? "removed" : "before"}`} html={old} />
            )}
            {next === null ? null : (
              <MockupFrame theme={theme} title={`${name}, ${old === null ? "new" : "after"}`} html={next} />
            )}
          </View>
        );
      })}
      {lines.length === 0 && changed.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
          The ticket already says this.
        </Text>
      ) : null}
      <View style={{ flexDirection: "row" }}>
        <Button
          theme={theme}
          icon={showingWhole ? "ChevronUp" : "ChevronDown"}
          label={showingWhole ? "Show only the changes" : "Full ticket with this change"}
          onPress={() => setShowingWhole(!showingWhole)}
        />
      </View>
      {showingWhole ? <FullTicket theme={theme} ticket={after} /> : null}
    </View>
  );
}

function ChangedLine({ theme, line: { change, text } }: { theme: Theme; line: DiffLine }) {
  const { colors } = theme;
  const size = fontSize(theme, "sm");
  if (change === "same") {
    return (
      <Text style={{ color: colors.foreground, fontSize: size, fontWeight: "600" }}>
        {text.replace(/^#+ /, "")}
      </Text>
    );
  }
  const color = change === "added" ? colors.statusSuccess : colors.statusDanger;
  return (
    <View accessibilityLabel={`${change}: ${text}`} style={{ flexDirection: "row", gap: 6 }}>
      <Text style={{ color, fontSize: size }}>{change === "added" ? "+" : "−"}</Text>
      <Text
        style={{
          flex: 1,
          color,
          fontSize: size,
          textDecorationLine: change === "removed" ? "line-through" : "none",
        }}
      >
        {text.replace(/^(\s*)[-*] /, "$1")}
      </Text>
    </View>
  );
}
