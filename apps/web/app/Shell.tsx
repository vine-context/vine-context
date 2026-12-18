// The app's frame, full screen as Claude's and Codex's are: chats down the
// left under a context switcher, the conversation in the middle, and the
// context itself (claims, open questions, conflicts) in a panel on the right
// that can be resized or put away. The graph is a page of its own, in the
// conversation's place.
// People are in the header: who is in the context, and who is linked now.
//
// Wide screens show the panels inline. Narrower ones open them as drawers
// from the header: the chats from the start edge, the context from the end.
import { Avatar } from "@squonkstack/ui/avatar";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { DropdownMenu, type DropdownMenuEntry } from "@squonkstack/ui/dropdown-menu";
import { HStack } from "@squonkstack/ui/hstack";
import { AddIcon, ArrowLeftIcon, CheckIcon, ChevronDownIcon, DeleteIcon, LayersIcon, LogInIcon, SettingsIcon } from "@squonkstack/ui/icon";
import { Link } from "@squonkstack/ui/link";
import { IconButton } from "@squonkstack/ui/icon-button";
import type { IconProps } from "@squonkstack/ui/icon";
import { Popover } from "@squonkstack/ui/popover";
import { Tabs } from "@squonkstack/ui/tabs";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState, type ReactNode } from "react";
import { Brand } from "../../src/brand.js";
import type { ChatSummary } from "./chats.js";
import { Claims, ConflictsTab, People, Questions, type ContextData } from "./Context.js";
import type { Row, Vine } from "./vine.js";
import { distinctInitials } from "./names.js";

const small = { fontSize: "var(--squonk-roles-type-small)" } as const;

/** Whether a media query holds, kept up to date. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}
/** Room for the chats beside the conversation. */
export const SIDEBAR_INLINE = "(min-width: 820px)";
/** Room for the context panel too. */
export const PANEL_INLINE = "(min-width: 1180px)";

/** Which panels are open, kept between visits (nothing secret). */
export interface Layout {
  sidebar: boolean;
  panel: boolean;
  graph: boolean;
  /** The panel's tab. */
  tab: "claims" | "questions" | "conflicts";
  /** Sizes as ResizablePanels reports them, by group. */
  sizes: Record<string, number[]>;
}
// The example keeps a layout of its own, and opens on the graph with the panel put away, so the graph has the room to be read:
// it is there to be looked at, and the graph lists its items beside it.
const layoutKey = (example: boolean) => (example ? "vine-layout-example" : "vine-layout");
export function loadLayout(example = false): Layout {
  const d: Layout = { sidebar: true, panel: !example, graph: example, tab: "claims", sizes: {} };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(layoutKey(example)) ?? "{}") };
  } catch {
    return d;
  }
}
export const saveLayout = (l: Layout, example = false) => localStorage.setItem(layoutKey(example), JSON.stringify(l));

/** When a chat was last used, as the list says it. */
function when(t: number): string {
  const d = new Date(t);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The context switcher: the open context's name, and every other this browser holds. */
export function ContextSwitcher({ context, contexts, onOpen, onAdd, onManage, example, onLeaveExample }: { context?: string; contexts: string[]; onOpen(name: string): void; onAdd?(): void; onManage?(): void; example: boolean; onLeaveExample(): void }) {
  const items: DropdownMenuEntry[] = [
    ...contexts.map((c) => ({ key: `c:${c}`, label: c, icon: c === context ? <CheckIcon /> : <LayersIcon />, onSelect: () => c !== context && onOpen(c) })),
    "separator" as const,
    ...(onAdd ? [{ key: "add", label: "Start or join a context", icon: <AddIcon />, onSelect: onAdd }] : []),
    ...(onManage ? [{ key: "manage", label: "Manage contexts", icon: <SettingsIcon />, onSelect: onManage }] : []),
    ...(example ? [{ key: "leave", label: "Leave the example", icon: <LogInIcon />, onSelect: onLeaveExample }] : []),
  ];
  return (
    <DropdownMenu
      className="vine-switcher"
      triggerLabel={`Switch context: ${context ?? "none open"}`}
      items={items}
      trigger={
        <span style={{ display: "flex", alignItems: "center", gap: "var(--squonk-spacing-xs)", width: "100%", minWidth: 0 }}>
          <LayersIcon />
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "start", fontWeight: 600 }}>{context ?? "Choose a context"}</span>
          <ChevronDownIcon />
        </span>
      }
    />
  );
}

/** One saved chat in the list: open it, or delete it after a second press. */
function ChatRow({ chat, current, disabled, onOpen, onDelete }: { chat: ChatSummary; current: boolean; disabled: boolean; onOpen(): void; onDelete(): void }) {
  const [doomed, setDoomed] = useState(false);
  const [hover, setHover] = useState(false);
  return (
    <li
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => (setHover(false), setDoomed(false))}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--squonk-spacing-xxs)",
        borderRadius: "var(--squonk-roles-radius-list-item)",
        background: current ? "var(--squonk-colors-background-subtle)" : hover ? "var(--squonk-colors-tone-neutral-subtle)" : "transparent",
      }}
    >
      <button
        type="button"
        disabled={disabled}
        aria-current={current ? "page" : undefined}
        onClick={onOpen}
        style={{ all: "unset", flex: 1, minWidth: 0, cursor: disabled ? "default" : "pointer", padding: "var(--squonk-spacing-xs) var(--squonk-spacing-sm)", lineHeight: "var(--squonk-roles-type-tight-line-height)" }}
      >
        <Text as="span" truncate weight={current ? "bold" : undefined} style={{ display: "block" }}>
          {chat.title || "New chat"}
        </Text>
        <Text as="span" tone="muted" style={{ ...small, display: "block" }}>
          {when(chat.updated)} · {chat.messages} {chat.messages === 1 ? "message" : "messages"}
        </Text>
      </button>
      {doomed ? (
        <Button variant="danger" disabled={disabled} onClick={onDelete}>
          Delete
        </Button>
      ) : (
        (hover || current) && <IconButton icon={<DeleteIcon />} label={`Delete the chat "${chat.title}"`} variant="ghost" disabled={disabled} onClick={() => setDoomed(true)} />
      )}
    </li>
  );
}

export interface SidebarProps {
  context?: string;
  contexts: string[];
  chats: ChatSummary[];
  chatId?: string;
  you?: Row;
  /** This browser's name, for when no context is open to say who you are in it. */
  name?: string;
  /** Opens the form that changes your name. */
  onEditName(): void;
  example: boolean;
  onOpenContext(name: string): void;
  onAddContext?(): void;
  onManage?(): void;
  onLeaveExample(): void;
  onNewChat(): void;
  onOpenChat(id: string): void;
  onDeleteChat(id: string): void;
  onSettings(): void;
  site: string;
  /** A control to put the sidebar away, beside the brand. */
  close?: ReactNode;
}

/** The left side: brand, context switcher, new chat, the chats, and who you are. */
export function SidebarBody(p: SidebarProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <VStack gap="sm" style={{ padding: "var(--squonk-spacing-sm)" }}>
        <HStack justify="between" align="center">
          <a href={p.site} style={{ color: "inherit", textDecoration: "none" }} aria-label="Vine Context, the site">
            <Brand />
          </a>
          {p.close}
        </HStack>
        <ContextSwitcher context={p.context} contexts={p.contexts} onOpen={p.onOpenContext} onAdd={p.onAddContext} onManage={p.onManage} example={p.example} onLeaveExample={p.onLeaveExample} />
        {/* As plain to find as a new chat: starting a context, or joining one with a code someone sent. */}
        {p.onAddContext && (
          <Button variant="secondary" fullWidth onClick={p.onAddContext}>
            <LayersIcon /> New context
          </Button>
        )}
        {p.context && (
          <Button variant="primary" fullWidth onClick={p.onNewChat}>
            <AddIcon /> New chat
          </Button>
        )}
      </VStack>
      <nav aria-label="Chats" style={{ flex: 1, minHeight: 0, overflowY: "auto", paddingInline: "var(--squonk-spacing-xs)" }}>
        {p.context && (
          <>
            <div style={{ padding: "var(--squonk-spacing-xs) var(--squonk-spacing-sm)" }}>
              <Text variant="eyebrow" tone="muted">
                Chats
              </Text>
            </div>
            {p.chats.length === 0 ? (
              <Text tone="muted" style={{ ...small, display: "block", padding: "0 var(--squonk-spacing-sm)" }}>
                Chats with {p.context} are kept in this browser.
              </Text>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                {p.chats.map((c) => (
                  <ChatRow key={c.id} chat={c} current={c.id === p.chatId} disabled={false} onOpen={() => p.onOpenChat(c.id)} onDelete={() => p.onDeleteChat(c.id)} />
                ))}
              </ul>
            )}
          </>
        )}
      </nav>
      {/* The way back to the site, by name: on a phone this drawer is the only place for it. */}
      <div style={{ padding: "var(--squonk-spacing-xs) var(--squonk-spacing-md)" }}>
        <Link href={p.site} variant="subtle" underline="hover" style={{ display: "inline-flex", alignItems: "center", gap: "var(--squonk-spacing-xs)", minHeight: 32 }}>
          <ArrowLeftIcon /> vine-context.org
        </Link>
      </div>
      <div style={{ borderTop: "1px solid var(--squonk-roles-color-divider)", padding: "var(--squonk-spacing-sm)" }}>
        <HStack gap="xs" align="center" justify="between">
          {/* You: the whole of it opens the form that changes your name, so the name keeps the row's width. */}
          <button type="button" className="vine-you" aria-label="Change your name" title="Change your name" onClick={p.onEditName}>
            {(p.you?.name ?? p.name) && <Avatar name={String(p.you?.name ?? p.name)} />}
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              <span style={{ display: "flex", alignItems: "center", gap: "var(--squonk-spacing-xxs)", minWidth: 0 }}>
                <Text as="span" truncate weight="bold">
                  {p.you?.name ?? p.name ?? "You"}
                </Text>
              </span>
              {p.you?.role && (
                <Text as="span" tone="muted" style={small}>
                  {String(p.you.role).replace(/^./, (c) => c.toUpperCase())}
                </Text>
              )}
            </span>
          </button>
          <IconButton icon={<SettingsIcon />} label="Settings" tooltip variant="ghost" onClick={p.onSettings} />
        </HStack>
      </div>
    </div>
  );
}

/** Who is in the context, as faces in the header; the list and the way to invite open from them. */
export function PeopleStack({ vine, context, data, canInvite, compact = false, tiny = false, onEditName }: { vine: Vine; context: string; data: ContextData; canInvite: boolean; /** A phone's header: fewer faces, and no words. */ compact?: boolean; /** The narrowest header: one face and a count, so the context's name keeps its room. */ tiny?: boolean; onEditName?(): void }) {
  const people: Row[] = (data.info.people ?? []).filter((p: Row) => !p.removed_at);
  const others = people.filter((p) => p.name !== data.info.you?.name);
  const linked = others.filter((p) => p.online).length;
  const shown = people.slice(0, tiny ? 1 : compact ? 2 : 4);
  // Names that would show the same initials are told apart (the example's three are all CR).
  const apart = distinctInitials(people.map((p) => String(p.name)));
  return (
    <Popover
      size="md"
      placement="bottom-end"
      title={`People in ${context}`}
      description={others.length ? `${linked} of ${others.length} linked now` : "Only you so far"}
      trigger={
        <button
          type="button"
          aria-label={`People: ${people.length}, ${linked} linked`}
          style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: tiny ? "var(--squonk-spacing-xxs)" : "var(--squonk-spacing-sm)", padding: tiny ? "var(--squonk-spacing-xs) 0" : "var(--squonk-spacing-xs) var(--squonk-spacing-sm)", borderRadius: "var(--squonk-roles-radius-list-item)" }}
        >
          <span style={{ display: "flex" }}>
            {shown.map((p, i) => (
              <span key={p.fingerprint ?? p.name} style={{ marginInlineStart: i ? -6 : 0, borderRadius: "50%", boxShadow: "0 0 0 2px var(--squonk-colors-background-default)", position: "relative" }}>
                <Avatar name={String(p.name)} initials={apart.get(String(p.name))} />
                {p.online && p.name !== data.info.you?.name && (
                  <span aria-hidden style={{ position: "absolute", right: 0, bottom: 0, width: 9, height: 9, borderRadius: "50%", background: "var(--squonk-colors-success)", boxShadow: "0 0 0 2px var(--squonk-colors-background-default)" }} />
                )}
              </span>
            ))}
          </span>
          {people.length > shown.length && (
            <Text as="span" tone="muted" style={small}>
              +{people.length - shown.length}
            </Text>
          )}
          {!compact && (
            <Badge tone={linked ? "success" : "neutral"} variant="dot">
              {linked ? `${linked} linked` : others.length ? "None linked" : "Just you"}
            </Badge>
          )}
        </button>
      }
    >
      <People vine={vine} context={context} data={data} canInvite={canInvite} compact onEditName={onEditName} />
    </Popover>
  );
}

/** The right side: the context's claims, open questions and conflicts, each with its own forms. */
export function ContextPanel({ vine, context, data, refresh, tab, onTab, onAsk, inDrawer = false }: { vine: Vine; context: string; data: ContextData; refresh(): Promise<void>; tab: Layout["tab"]; onTab(t: Layout["tab"]): void; onAsk(text: string): void; /** In a drawer, which has its own padding and scroll. */ inDrawer?: boolean }) {
  const count = (n: number, tone = "neutral") => <Badge tone={tone}>{n}</Badge>;
  return (
    <div className={inDrawer ? "vine-panel-narrow" : undefined} style={inDrawer ? undefined : { height: "100%", overflowY: "auto", minHeight: 0 }}>
      <div style={inDrawer ? undefined : { padding: "0 var(--squonk-spacing-md) var(--squonk-spacing-md)" }}>
        <Tabs
          key={context}
          listLabel="The context"
          variant="line"
          fitted
          lazy
          stickyTop="0"
          stickyBackground="page"
          value={tab}
          onValueChange={(t) => onTab(t as Layout["tab"])}
          items={[
            { value: "claims", label: "Claims", badge: count(data.claims.length), content: <Claims vine={vine} context={context} data={data} refresh={refresh} /> },
            { value: "questions", label: "Questions", badge: count(data.questions.length), content: <Questions vine={vine} context={context} data={data} refresh={refresh} /> },
            { value: "conflicts", label: "Conflicts", badge: count(data.conflicts.length, data.conflicts.length ? "warning" : "neutral"), content: <ConflictsTab vine={vine} context={context} data={data} onAsk={onAsk} /> },
          ]}
        />
      </div>
    </div>
  );
}

/** A header button that opens or closes a panel, marked pressed while it is open. */
export function Toggle({ icon, label, on, onClick, badge }: { icon: React.ReactElement<IconProps>; label: string; on: boolean; onClick(): void; badge?: ReactNode }) {
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <IconButton icon={icon} label={label} aria-pressed={on} variant={on ? "secondary" : "ghost"} onClick={onClick} />
      {badge && <span style={{ position: "absolute", top: -4, right: -4, pointerEvents: "none" }}>{badge}</span>}
    </span>
  );
}
