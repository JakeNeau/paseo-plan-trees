import { HtmlFrame, Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { sectionsOf, type TicketDraft } from "../shared/ticket.ts";
import { CardSection, fontSize, type Theme } from "./controls.tsx";
import { changedLines, type DiffLine } from "./diff.ts";
import { Tint } from "./state-look.tsx";

const MOCKUP_HEIGHT = { min: 120, max: 900 };
const NO_TICKET: TicketDraft = { body: "", mockups: [] };

/** Fills a card with one part for each heading. */
export function TicketSections({ theme, ticket }: { theme: Theme; ticket: TicketDraft }) {
  return sectionsOf(ticket.body).map((section, index) => (
    <CardSection key={`${index}-${section.heading}`} theme={theme} first={index === 0}>
      {section.heading === null ? null : (
        <Text
          accessibilityRole="header"
          style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "base"), fontWeight: "600" }}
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
      {section.blocks.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "base") }}>Empty</Text>
      ) : null}
    </CardSection>
  ));
}

function MockupFrame({ theme, title, html }: { theme: Theme; title: string; html: string | null }) {
  const { colors } = theme;
  const small = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, overflow: "hidden" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        }}
      >
        <Icon name="AppWindow" size={13} color={colors.foregroundMuted} />
        <Text style={small}>{title}</Text>
      </View>
      {html === null ? (
        <Text style={{ ...small, color: colors.statusWarning, padding: 10 }}>This mockup file is missing.</Text>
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
  before: TicketDraft | null;
  after: TicketDraft | null;
}) {
  const { colors } = theme;
  const muted = { color: colors.foregroundMuted, fontSize: fontSize(theme, "base") };
  if (before === null) {
    return after === null ? null : <Text style={muted}>The item had no ticket before. All of the text is new.</Text>;
  }
  const next = after ?? NO_TICKET;
  const lines = changedLines(before.body, next.body);
  const htmlIn = (ticket: TicketDraft, name: string) =>
    ticket.mockups.find((mockup) => mockup.name === name)?.html ?? null;
  const names = [...new Set([...before.mockups, ...next.mockups].map(({ name }) => name))];
  const changed = names.filter((name) => htmlIn(before, name) !== htmlIn(next, name));
  if (lines.length === 0 && changed.length === 0) {
    return <Text style={muted}>The ticket has the same content as before.</Text>;
  }
  return (
    <View style={{ gap: 10 }}>
      {lines.length === 0 ? null : (
        <View
          role="group"
          aria-label="Changed lines"
          style={{
            paddingVertical: 4,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
            backgroundColor: colors.surface0,
            overflow: "hidden",
          }}
        >
          {lines.map((line, index) => (
            <ChangedLine key={index} theme={theme} line={line} />
          ))}
        </View>
      )}
      {changed.map((name) => {
        const [old, current] = [htmlIn(before, name), htmlIn(next, name)];
        return (
          <View key={name} style={{ gap: 8 }}>
            {old === null ? null : (
              <MockupFrame theme={theme} title={`${name}, ${current === null ? "removed" : "before"}`} html={old} />
            )}
            {current === null ? null : (
              <MockupFrame theme={theme} title={`${name}, ${old === null ? "new" : "after"}`} html={current} />
            )}
          </View>
        );
      })}
    </View>
  );
}

function ChangedLine({ theme, line: { change, text } }: { theme: Theme; line: DiffLine }) {
  const { colors } = theme;
  const size = fontSize(theme, "sm");
  if (change === "same") {
    return (
      <Text
        style={{
          paddingHorizontal: 10,
          paddingTop: 6,
          paddingBottom: 4,
          color: colors.foregroundMuted,
          fontSize: size,
          fontWeight: "600",
        }}
      >
        {text.replace(/^#+ /, "")}
      </Text>
    );
  }
  const color = change === "added" ? colors.statusSuccess : colors.statusDanger;
  return (
    <View
      accessible
      accessibilityLabel={`${change === "added" ? "Added" : "Removed"}: ${text}`}
      style={{ flexDirection: "row", gap: 8, paddingHorizontal: 10, paddingVertical: 4 }}
    >
      <Tint color={color} opacity={0.14} />
      <Text style={{ width: 10, color, fontSize: size, fontWeight: "700" }}>{change === "added" ? "+" : "−"}</Text>
      <Text style={{ flex: 1, color: colors.foreground, fontSize: size, lineHeight: size * 1.5 }}>
        {text.replace(/^(\s*)[-*] /, "$1").replace(/^#+ /, "")}
      </Text>
    </View>
  );
}
