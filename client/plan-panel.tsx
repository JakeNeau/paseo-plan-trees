import {
  type PluginWorkspacePanelProps,
  useActionHandler,
  useActionScope,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, type ScrollView as NativeScrollView, Text, View } from "react-native";
import type { Item, Snapshot, TreeKind } from "../shared/contract.ts";
import { isTabShown, newlySeen } from "./attention.ts";
import {
  Button,
  Card,
  CardSection,
  EmptyState,
  fontSize,
  Notice,
  type Theme,
  TouchContext,
} from "./controls.tsx";
import { type Draft, DraftsContext, isSamePlace, obstacleTo, useDrafts } from "./drafts.ts";
import { InfoCard, type InfoCardActions, TreeCard } from "./info-card.tsx";
import { ItemChat } from "./item-chat.tsx";
import { ItemEditor, linkingSteps, NewItemEditor } from "./item-editor.tsx";
import { ItemList } from "./item-list.tsx";
import type { MapBlock } from "./map-layout.ts";
import { marksOf, nextUnseen, type PerTree, type Place, unseenIds } from "./marks.ts";
import { NewPlanPlace } from "./new-plan-place.tsx";
import { MapLegend, PlanMap } from "./plan-map.tsx";
import { PlanNotices } from "./plan-notices.tsx";
import { type TreeView, usePlanView } from "./plan-view.ts";
import { TREE_NAMES } from "./rows.ts";
import { matchesOf, SearchField, SearchResults } from "./search-box.tsx";
import { lookOf } from "./state-look.tsx";
import { indexTree, sectionAt, type TreeIndex } from "./tree-index.ts";
import { TreeToggle } from "./tree-toggle.tsx";
import { useAiSearch } from "./use-ai-search.ts";
import { type Plans, usePlans } from "./use-plans.ts";
import { isAppInFront, useAppInFront } from "./use-app-in-front.ts";
import { useReducedMotion } from "./use-reduced-motion.ts";

/** The action that Escape runs while this scope is active. */
export const ZOOM_OUT_ACTION = "zoom.out";
export const ZOOMED_SCOPE = "zoomed-plan";

const TWO_COLUMN_WIDTH = 760;

export function PlanPanel(props: PluginWorkspacePanelProps) {
  const [width, setWidth] = useState(0);
  const plans = usePlans(props.workspaceId);
  const { theme, layout } = props;
  return (
    <TouchContext.Provider value={layout.compact || layout.platform !== "web"}>
      {/* React Native Web ignores an onLayout that appears after the first render, so this view stays mounted. */}
      <View
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      >
        {plans.snapshot ? (
          <Plan {...props} plans={plans} snapshot={plans.snapshot} wide={width >= TWO_COLUMN_WIDTH} />
        ) : plans.error ? (
          <EmptyState
            theme={theme}
            icon="TriangleAlert"
            title="The plan did not load"
            action={<Button theme={theme} icon="RotateCw" label="Try again" onPress={plans.retry} />}
          >
            {plans.error.message}
          </EmptyState>
        ) : (
          <Loading />
        )}
      </View>
    </TouchContext.Provider>
  );
}

function Plan({
  theme,
  workspaceId,
  tab,
  layout: { compact },
  plans,
  snapshot,
  wide,
}: PluginWorkspacePanelProps & {
  plans: Plans;
  snapshot: Snapshot;
  wide: boolean;
}) {
  const [view, setView] = usePlanView(tab);
  const [editing, setEditing] = useState<Place | null>(null);
  const [chatting, setChatting] = useState<Place | null>(null);
  /** Outlines that a search did not make. */
  const [pointedAt, setPointedAt] = useState<{ tree: TreeKind; ids: readonly string[] } | null>(null);
  const [revealed, setRevealed] = useState<RevealTarget | null>(null);
  /** False for a selection that the tab restored, so opening the panel leaves every mark. */
  const [hasSelected, setHasSelected] = useState(false);
  const [chosenFolder, setChosenFolder] = useState<string | null>(null);
  const { newPlanFolders } = plans;
  const newPlanFolder = newPlanFolders.find((folder) => folder === chosenFolder) ?? newPlanFolders[0];
  const drafts = useDrafts();
  const { setModified } = tab;
  const hasDrafts = drafts.all.length > 0;
  useEffect(() => {
    setModified(hasDrafts);
    return () => setModified(false);
  }, [hasDrafts, setModified]);
  const reducedMotion = useReducedMotion();
  const layout = useWorkspaceLayout(workspaceId);
  const appInFront = useAppInFront();
  const tabShown = useWorkspaceLayout(workspaceId, (state) => isTabShown(state, tab.id, compact));
  const ai: PerTree<ReturnType<typeof useAiSearch>> = {
    what: useAiSearch(workspaceId, "what"),
    how: useAiSearch(workspaceId, "how"),
  };
  const indexes = useMemo(
    () => ({ what: indexTree(snapshot.what), how: indexTree(snapshot.how) }),
    [snapshot.what, snapshot.how],
  );
  const marks = useMemo(
    () => ({ what: marksOf(snapshot, indexes.what), how: marksOf(snapshot, indexes.how) }),
    [snapshot, indexes],
  );

  const tree = view.shown;
  const index = indexes[tree];
  const { query } = view[tree];
  const sectionId = sectionAt(index, view[tree].sectionId);
  const selected = view[tree].selectedId === null ? undefined : index.get(view[tree].selectedId);
  const selectedId = selected?.id ?? null;
  const isSelected = (place: Place | null) => place?.tree === tree && place.itemId === selectedId;
  const matches = useMemo(() => matchesOf(index, query, ai[tree]), [index, query, ai[tree]]);
  const searching = query.trim() !== "";
  const outlined = useMemo(
    () =>
      new Set(
        pointedAt?.tree === tree ? pointedAt.ids : searching ? matches.map(({ itemId }) => itemId) : [],
      ),
    [pointedAt, tree, searching, matches],
  );

  const main = useReveal(reducedMotion);
  const side = useReveal(reducedMotion);
  const card = useRef<View>(null);
  const editor = useRef<View>(null);
  const rows = useRef(new Map<string, View>());
  useEffect(() => {
    if (revealed === null) return;
    if (revealed.type === "row") main.reveal(rows.current.get(revealed.id) ?? null);
    else (wide ? side : main).reveal((revealed.type === "card" ? card : editor).current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);

  const updateTree = (target: TreeKind, changes: Partial<TreeView>) =>
    setView((current) => ({ ...current, [target]: { ...current[target], ...changes } }));
  const zoom = (id: string | null) => updateTree(tree, { sectionId: id });
  const zoomOut = () => zoom(sectionId === null ? null : (index.get(sectionId)?.parentId ?? null));
  const select = (id: string | null) => {
    updateTree(tree, { selectedId: id });
    setHasSelected(true);
    setPointedAt(null);
    setEditing(null);
    setRevealed({ type: "card" });
  };
  /** Zooms only when the item is outside the current section. */
  const goTo = (place: Place, options: { readonly zoomAlways: boolean }) => {
    const target = indexes[place.tree];
    const current = sectionAt(target, view[place.tree].sectionId);
    const parentId = place.itemId === null ? null : (target.get(place.itemId)?.parentId ?? null);
    const isShown = place.itemId === null ? current === null : target.isWithin(place.itemId, current);
    setView((before) => ({
      ...before,
      shown: place.tree,
      [place.tree]: {
        ...before[place.tree],
        selectedId: place.itemId,
        sectionId: isShown && !options.zoomAlways ? current : parentId,
      },
    }));
    setHasSelected(true);
    setPointedAt(null);
    setEditing(null);
    setChatting(null);
    setRevealed({ type: "card" });
  };
  const show = (next: TreeKind) => {
    if (next === tree) return;
    const linked = selected === undefined ? [] : linksOf(indexes, tree, selected);
    setView((current) => ({ ...current, shown: next }));
    setPointedAt(linked.length === 0 ? null : { tree: next, ids: linked });
    setEditing(null);
  };
  const press = (id: string | null) => {
    const zoomsIn = id === selectedId && id !== sectionId && id !== null && index.childrenOf(id).length > 0;
    if (zoomsIn) zoom(id);
    select(id);
  };
  const pressBlock = (block: MapBlock) => {
    if (block.type === "item") return press(block.id);
    if (block.sectionId !== sectionId) return press(block.sectionId);
    setPointedAt({ tree, ids: block.ids });
    setRevealed({ type: "row", id: block.ids[0] });
  };
  const search = (text: string) => {
    ai[tree].discard();
    setPointedAt(null);
    updateTree(tree, { query: text });
  };

  const scope = useActionScope(ZOOMED_SCOPE, { active: sectionId !== null && !isSelected(chatting) });
  useActionHandler(ZOOM_OUT_ACTION, zoomOut, { scope });

  const next = nextUnseen(indexes, marks, { tree, itemId: selectedId });
  const place: Place = { tree, itemId: selectedId };
  const scroller = wide ? side : main;
  const showsCard = hasSelected && !isSelected(chatting) && index.tree.problem === null;
  const pending = useRef(new Set<string>());
  /** Marks what the user looks at, so a change that arrives while the user is away keeps its mark. */
  const markShown = () => {
    // the app can lose the focus between a render and the answer of the measurement
    const seenNow = () =>
      newlySeen(
        snapshot,
        place,
        { isAppInFront: isAppInFront(), isTabShown: tabShown, isCardShown: showsCard },
        pending.current,
      );
    if (seenNow() === null) return;
    scroller.whenVisible(card.current, () => {
      const seen = seenNow();
      if (seen === null) return;
      const ids = [...seen.changeIds, ...seen.removalIds];
      for (const id of ids) pending.current.add(id);
      plans.markSeen(seen).then((marked) => {
        if (!marked) for (const id of ids) pending.current.delete(id);
      });
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(markShown, [snapshot, tree, selectedId, showsCard, wide, appInFront, tabShown]);
  const chat = selected && isSelected(chatting) ? selected : null;
  const actions: InfoCardActions = {
    undo: plans.undo,
    follow: (id) => goTo({ tree: tree === "what" ? "how" : "what", itemId: id }, { zoomAlways: false }),
    zoom,
    openTicket: (id) => layout.open({ panelId: "ticket", params: { tree, id } }),
    toggleEditing: () => {
      setEditing(isSelected(editing) ? null : place);
      if (!isSelected(editing)) setRevealed({ type: "editor" });
    },
    openChat: () => setChatting(place),
  };
  const isEmpty = index.tree.items.length === 0;

  const searchField = (
    <SearchField theme={theme} index={index} query={query} ai={ai[tree]} onChange={search} onClose={() => search("")} />
  );
  const attention = next ? (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button
        theme={theme}
        tone="primary"
        icon="ArrowRight"
        label="Show next"
        accessibilityLabel="Show the next item that you have not looked at"
        onPress={() => goTo(next, { zoomAlways: true })}
      />
      <Button
        theme={theme}
        icon="CheckCheck"
        label="Mark all as looked at"
        onPress={() => void plans.markSeen(unseenIds(snapshot, null))}
      />
    </View>
  ) : null;
  const results = searching ? (
    <SearchResults
      key={query}
      theme={theme}
      index={index}
      marks={marks[tree]}
      query={query}
      ai={ai[tree]}
      matches={matches}
      selectedId={selectedId}
      onPick={(id) => goTo({ tree, itemId: id }, { zoomAlways: false })}
    />
  ) : null;
  const map = (
    <Card theme={theme} label="Map">
      <CardSection theme={theme} first>
        {sectionId === null ? null : (
          <Path theme={theme} index={index} sectionId={sectionId} onZoom={zoom} onZoomOut={zoomOut} />
        )}
        <PlanMap
          key={tree}
          theme={theme}
          index={index}
          marks={marks[tree]}
          sectionId={sectionId}
          selectedId={selectedId}
          outlined={outlined}
          reducedMotion={reducedMotion}
          onPress={pressBlock}
        />
        <MapLegend theme={theme} index={index} marks={marks[tree]} />
      </CardSection>
    </Card>
  );
  const newItem = (
    <NewItemEditor
      theme={theme}
      tree={tree}
      itemId={null}
      task={{ type: "add", parentId: null }}
      save={(operation) => plans.save(operation, newPlanFolder)}
      onClose={() => setEditing(null)}
    />
  );
  const details = selected ? (
    <>
      <InfoCard
        ref={card}
        theme={theme}
        tree={tree}
        indexes={indexes}
        marks={marks}
        snapshot={snapshot}
        item={selected}
        sectionId={sectionId}
        editing={isSelected(editing)}
        actions={actions}
      />
      {isSelected(editing) ? (
        <ItemEditor
          ref={editor}
          key={`${tree}#${selected.id}`}
          theme={theme}
          indexes={indexes}
          item={selected}
          tree={tree}
          change={plans.change}
          save={plans.save}
          onAsk={() => plans.ask(questionFor(tree, selected))}
          onDeleted={() => select(selected.parentId)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  ) : (
    <TreeCard
      ref={card}
      theme={theme}
      index={index}
      removals={snapshot.removals.filter((removal) => removal.tree === tree && removal.parentId === null)}
      editor={isSelected(editing) ? newItem : null}
      onAdd={() => setEditing(place)}
      onUndo={plans.undo}
    />
  );
  const list = (
    <ItemList
      theme={theme}
      index={index}
      marks={marks[tree]}
      sectionId={sectionId}
      selectedId={selectedId}
      outlined={outlined}
      onPress={press}
      onToggleDone={(item) =>
        plans.change({ type: "update", tree, id: item.id, changes: { done: !item.done } })
      }
      rowRef={(id, row) => {
        if (row) rows.current.set(id, row);
        else rows.current.delete(id);
      }}
    />
  );
  const chatPane = chat ? (
    <ChatPane
      theme={theme}
      index={index}
      item={chat}
      scrolls={chatOf(snapshot, tree, chat).agentId === null}
      onClose={() => setChatting(null)}
    >
      <ItemChat
        key={`${tree}#${chat.id}`}
        theme={theme}
        workspaceId={workspaceId}
        tree={tree}
        item={chat}
        {...chatOf(snapshot, tree, chat)}
        onUndo={(id) => plans.undo({ type: "batch", id })}
      />
    </ChatPane>
  ) : null;
  const padding = wide ? 16 : 12;

  const content =
    index.tree.problem !== null ? (
      <View style={{ padding }}>
        <Card theme={theme}>
          <CardSection theme={theme} first>
            <Notice theme={theme} icon="TriangleAlert" tone="danger" title="The plan file cannot be read">
              {`plan-trees/plan.${tree}.md stays unchanged until someone corrects it. ${index.tree.problem}`}
            </Notice>
          </CardSection>
        </Card>
      </View>
    ) : isEmpty && snapshot.removals.every((removal) => removal.tree !== tree) ? (
      <View style={{ padding }}>
        <Card theme={theme}>
          <EmptyTree
            theme={theme}
            tree={tree}
            editor={isSelected(editing) ? newItem : null}
            onAdd={() => setEditing(place)}
          />
          {newPlanFolders.length > 1 ? (
            <NewPlanPlace
              theme={theme}
              folders={newPlanFolders}
              chosen={newPlanFolder}
              onChoose={setChosenFolder}
            />
          ) : null}
        </Card>
      </View>
    ) : wide ? (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <RevealScroll view={main} style={{ flex: 1.7 }} padding={padding}>
          {map}
          {isEmpty ? null : list}
        </RevealScroll>
        <View style={{ flex: 1, minWidth: 0, borderLeftWidth: 1, borderColor: theme.colors.border }}>
          {chatPane ?? (
            <RevealScroll view={side} onMove={markShown} style={{ flex: 1 }} padding={padding}>
              {results}
              {details}
            </RevealScroll>
          )}
        </View>
      </View>
    ) : (
      (chatPane ?? (
        <RevealScroll view={main} onMove={markShown} style={{ flex: 1 }} padding={padding}>
          {searchField}
          {results}
          {map}
          {details}
          {isEmpty ? null : list}
        </RevealScroll>
      ))
    );

  const showsTools = index.tree.problem === null && !isEmpty;
  const isOpen = (draft: Draft) =>
    isSamePlace(draft, editing) && isSelected(draft) && !chat && obstacleTo(draft, indexes) === null;
  const closedDrafts = drafts.all.filter((draft) => !isOpen(draft));
  return (
    <DraftsContext.Provider value={drafts}>
      <View
        style={{
          gap: 10,
          padding,
          paddingBottom: 12,
          borderBottomWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <TreeToggle theme={theme} shown={tree} indexes={indexes} marks={marks} onShow={show} />
        {wide ? (
          showsTools || attention ? (
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ flex: 1 }}>{showsTools ? searchField : null}</View>
              {attention}
            </View>
          ) : null
        ) : chat ? null : (
          attention
        )}
        <PlanNotices theme={theme} plans={plans} />
        {closedDrafts.map((draft) => (
          <ClosedDraft
            key={`${draft.tree}#${draft.itemId}`}
            theme={theme}
            indexes={indexes}
            draft={draft}
            onContinue={() => {
              goTo(draft, { zoomAlways: false });
              setEditing({ tree: draft.tree, itemId: draft.itemId });
              setRevealed({ type: "editor" });
            }}
            onDiscard={() => drafts.drop(draft)}
          />
        ))}
      </View>
      {content}
    </DraftsContext.Provider>
  );
}

/** Leads back to text that the user did not save, or shows the text when its editor cannot open. */
function ClosedDraft({
  theme,
  indexes,
  draft,
  onContinue,
  onDiscard,
}: {
  theme: Theme;
  indexes: PerTree<TreeIndex>;
  draft: Draft;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  const { colors } = theme;
  const obstacle = obstacleTo(draft, indexes);
  const name = draft.itemId === null ? TREE_NAMES[draft.tree] : indexes[draft.tree].get(draft.itemId)?.text;
  return (
    <Card theme={theme} label="Unsaved text">
      <CardSection theme={theme} first>
        <Notice theme={theme} icon="PencilLine" title="You have unsaved text">
          {obstacle ?? `It belongs to “${name}”.`}
        </Notice>
        {obstacle === null ? null : (
          <ScrollView style={{ flexGrow: 0, maxHeight: 140, borderRadius: 8, backgroundColor: colors.surface0 }}>
            <Text selectable style={{ padding: 10, color: colors.foreground, fontSize: fontSize(theme, "base") }}>
              {draft.text}
            </Text>
          </ScrollView>
        )}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {obstacle === null ? <Button theme={theme} icon="Pencil" label="Continue" onPress={onContinue} /> : null}
          <Button theme={theme} tone="quiet" label="Discard" onPress={onDiscard} />
        </View>
      </CardSection>
    </Card>
  );
}

function linksOf(indexes: PerTree<TreeIndex>, tree: TreeKind, item: Item): readonly string[] {
  if (tree === "how") return item.what === null ? [] : [item.what];
  return linkingSteps(indexes, item.id)
    .filter((step) => step.what === item.id)
    .map(({ id }) => id);
}

function chatOf({ chats, batches }: Snapshot, tree: TreeKind, item: Item) {
  const agentId = chats.find((chat) => chat.tree === tree && chat.itemId === item.id)?.agentId ?? null;
  return { agentId, batch: batches.find((batch) => batch.agentId === agentId) ?? null };
}

function questionFor(tree: TreeKind, item: Item): string {
  return `Look into this question from our plan: “${item.text}” (tree ${tree}, item ${item.id}). Record your findings as its note with plan_trees_change.\n`;
}

type RevealTarget = { readonly type: "card" | "editor" } | { readonly type: "row"; readonly id: string };

interface Reveal {
  readonly scroll: RefObject<NativeScrollView | null>;
  readonly content: RefObject<View | null>;
  readonly visible: RefObject<{ top: number; height: number }>;
  /** Scrolls only when the start of the target is out of sight. */
  readonly reveal: (target: View | null) => void;
  /** Runs the action when a part of the target is in sight. A hidden panel has no height, so nothing in it is. */
  readonly whenVisible: (target: View | null, action: () => void) => void;
}

function useReveal(reducedMotion: boolean): Reveal {
  const scroll = useRef<NativeScrollView>(null);
  const content = useRef<View>(null);
  const visible = useRef({ top: 0, height: 0 });
  const reveal = (target: View | null) => {
    if (!target || !content.current) return;
    target.measureLayout(content.current, (_left, top) => {
      const { top: start, height } = visible.current;
      if (top >= start && top < start + height * 0.6) return;
      scroll.current?.scrollTo({ y: Math.max(0, top - 12), animated: !reducedMotion });
    });
  };
  const whenVisible = (target: View | null, action: () => void) => {
    if (!target || !content.current) return;
    target.measureLayout(content.current, (_left, top, _width, height) => {
      const { top: start, height: shown } = visible.current;
      if (height > 0 && top < start + shown && top + height > start) action();
    });
  };
  return { scroll, content, visible, reveal, whenVisible };
}

function RevealScroll({
  view: { scroll, content, visible },
  onMove,
  style,
  padding,
  children,
}: {
  view: Reveal;
  /** Runs when other content can have come into sight. */
  onMove?: () => void;
  style: { flex: number };
  padding: number;
  children: ReactNode;
}) {
  // the view outlives this component, and a new scroll view starts at the top
  useEffect(() => {
    visible.current.top = 0;
  }, [visible]);
  return (
    <ScrollView
      ref={scroll}
      style={style}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={32}
      onLayout={({ nativeEvent }) => {
        visible.current.height = nativeEvent.layout.height;
        // a workspace that the user returns to only gets its size back
        onMove?.();
      }}
      onScroll={({ nativeEvent }) => {
        visible.current.top = nativeEvent.contentOffset.y;
        onMove?.();
      }}
    >
      <View ref={content} collapsable={false} style={{ gap: 12, padding, paddingBottom: 32 }}>
        {children}
      </View>
    </ScrollView>
  );
}

function Path({
  theme,
  index,
  sectionId,
  onZoom,
  onZoomOut,
}: {
  theme: Theme;
  index: TreeIndex;
  sectionId: string;
  onZoom: (id: string | null) => void;
  onZoomOut: () => void;
}) {
  const { colors } = theme;
  const touch = useContext(TouchContext);
  const crumbs = [
    { id: null, text: TREE_NAMES[index.tree.kind] },
    ...index.ancestorsOf(sectionId),
    { id: sectionId, text: index.get(sectionId)?.text ?? "" },
  ];
  return (
    <View style={{ flexDirection: touch ? "column" : "row", gap: 8 }}>
      <View
        role="navigation"
        aria-label="Path"
        style={{ flex: touch ? undefined : 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}
      >
        {crumbs.map(({ id, text }, position) => {
          const current = position === crumbs.length - 1;
          return (
            <View key={id ?? "top"} style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center" }}>
              {position === 0 ? null : <Icon name="ChevronRight" size={13} color={colors.foregroundMuted} />}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={current ? `${text}, current section` : `Zoom out to ${text}`}
                disabled={current}
                hitSlop={8}
                onPress={() => onZoom(id)}
                style={({ pressed }) => ({ flexShrink: 1, paddingHorizontal: 4, paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    maxWidth: current ? 320 : 150,
                    color: current ? colors.foreground : colors.foregroundMuted,
                    fontSize: fontSize(theme, "sm"),
                    fontWeight: current ? "600" : "400",
                  }}
                >
                  {text}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} icon="ArrowUp" label="Up one level" onPress={onZoomOut} />
        <Button theme={theme} icon="ChevronsUp" label="Top" onPress={() => onZoom(null)} />
      </View>
    </View>
  );
}

function ChatPane({
  theme,
  index,
  item,
  scrolls,
  onClose,
  children,
}: {
  theme: Theme;
  index: TreeIndex;
  item: Item;
  /** Off once the conversation starts, because it scrolls itself. */
  scrolls: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { colors } = theme;
  const look = lookOf(theme, index.stateOf(item.id));
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <Button theme={theme} tone="quiet" icon="ArrowLeft" label="Close the chat" hideLabel onPress={onClose} />
        <Icon name={look.icon} size={15} color={look.ink} />
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, "base"), fontWeight: "600" }}
        >
          {item.text}
        </Text>
      </View>
      {scrolls ? (
        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, padding: 12 }}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1, minHeight: 0, padding: 12 }}>{children}</View>
      )}
    </View>
  );
}

function EmptyTree({
  theme,
  tree,
  editor,
  onAdd,
}: {
  theme: Theme;
  tree: TreeKind;
  editor: ReactNode;
  onAdd: () => void;
}) {
  return (
    <EmptyState
      theme={theme}
      icon={tree === "what" ? "Target" : "ListChecks"}
      title={tree === "what" ? "What do you want?" : "How will you build it?"}
      action={
        editor ?? (
          <Button
            theme={theme}
            tone="primary"
            icon="Plus"
            label={tree === "what" ? "Add the first item" : "Add the first step"}
            onPress={onAdd}
          />
        )
      }
    >
      {tree === "what"
        ? "Add something you want, or a question you need to look into. You can also ask an agent to start the plan."
        : "Break the work into steps. Each step can link the item that it delivers and wait for other steps."}
    </EmptyState>
  );
}
