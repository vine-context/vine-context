// A settings page as rows in titled groups: what a thing is and a short line
// of help on the left, its value or control on the right.

import { Block } from "@squonkstack/ui/block";
import { Button } from "@squonkstack/ui/button";
import { Heading } from "@squonkstack/ui/heading";
import { ChevronDownIcon, ChevronUpIcon } from "@squonkstack/ui/icon";
import { Switch } from "@squonkstack/ui/switch";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { Children, useState, type ReactNode } from "react";

const LINE = "1px solid var(--squonk-colors-border-default)";

/** Rows about one thing, in a box with a title. Rows that don't apply are left out by passing false or null. */
export const Group = ({ title, id, children }: { title: string; id?: string; children: ReactNode }) => (
  <VStack as="section" gap="xs" id={id}>
    <Heading as="h2" level={5}>
      {title}
    </Heading>
    <Block bordered radius="md" background="surface">
      {Children.toArray(children).map((row, i) => (
        <div key={i} style={i ? { borderTop: LINE } : undefined}>
          {row}
        </div>
      ))}
    </Block>
  </VStack>
);

/**
 * One row. `value` is plain text to read, `control` something to press.
 * `more` is closed behind a button (Show, or `moreLabel`) until asked for. On a narrow screen a
 * value too long to sit beside its name goes under it.
 */
export function Row(p: { name: string; help?: ReactNode; tone?: "warning" | "error"; value?: ReactNode; control?: ReactNode; more?: ReactNode; moreLabel?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Block paddingInline="md" paddingBlock="sm">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--squonk-spacing-xs) var(--squonk-spacing-md)" }}>
        <VStack gap="none" style={{ flex: p.help ? "1 1 10rem" : "1 1 auto", minWidth: 0 }}>
          <Text weight="bold">{p.name}</Text>
          {p.help && <Text tone={p.tone ?? "muted"}>{p.help}</Text>}
        </VStack>
        {(p.value !== undefined || p.control || p.more) && (
          <div style={{ display: "flex", alignItems: "center", gap: "var(--squonk-spacing-sm)", minWidth: 0 }}>
            {p.value !== undefined && (
              <Text as="span" style={{ overflowWrap: "anywhere" }}>
                {p.value}
              </Text>
            )}
            {p.control}
            {p.more && (
              <Button variant="secondary" aria-expanded={open} aria-label={`${open ? "Hide" : (p.moreLabel ?? "Show")}: ${p.name}`} onClick={() => setOpen(!open)}>
                {open ? "Hide" : (p.moreLabel ?? "Show")} {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
              </Button>
            )}
          </div>
        )}
      </div>
      {open && p.more && <div style={{ marginTop: "var(--squonk-spacing-sm)" }}>{p.more}</div>}
    </Block>
  );
}

/** A switch as a row's control. Its name is the row's, with what it is about for a screen reader. */
export const RowSwitch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <Switch aria-label={label} checked={on} onChange={onChange} style={{ gap: 0 }} />
);

/** Names and values in two columns, for what a row's Show opens. */
export const Pairs = ({ of }: { of: [name: string, value: ReactNode][] }) => (
  <dl style={{ display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", gap: "var(--squonk-spacing-xxs) var(--squonk-spacing-md)", margin: 0 }}>
    {of.map(([name, value]) => (
      <div key={name} style={{ display: "contents" }}>
        <Text as="dt" tone="muted">
          {name}
        </Text>
        <Text as="dd" style={{ margin: 0, overflowWrap: "anywhere" }}>
          {value}
        </Text>
      </div>
    ))}
  </dl>
);
