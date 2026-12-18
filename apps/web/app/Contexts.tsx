// The contexts this browser holds, in Settings: open one, or delete this
// browser's copy of one. Deleting means what `delete_context` means on a
// machine: the copy here goes and nothing is said to the group.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { DeleteIcon, EditIcon } from "@squonkstack/ui/icon";
import { Split } from "@squonkstack/ui/split";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { Textarea } from "@squonkstack/ui/textarea";
import { VStack } from "@squonkstack/ui/vstack";
import { useState, type FormEvent } from "react";
import type { Vine } from "./vine.js";
import { DESCRIPTION_MAX, describeParams } from "./describe.js";

export function ContextsCard({
  vine,
  contexts,
  current,
  locked,
  onOpen,
  onDeleted,
}: {
  vine: Vine;
  contexts: string[];
  /** The one on screen behind Settings. */
  current?: string;
  /** The example's profile: its one context is left by leaving the example, not deleted. */
  locked?: boolean;
  onOpen(name: string): void;
  /** After a context's files are gone: its name, and the contexts this browser still has. */
  onDeleted(name: string, left: string[]): void;
}) {
  const [doomed, setDoomed] = useState<string>();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ask = (name?: string) => {
    setDoomed(name);
    setTyped("");
    setError(undefined);
  };
  const remove = (e: FormEvent) => {
    e.preventDefault();
    if (!doomed || typed.trim() !== doomed) return;
    setBusy(true);
    setError(undefined);
    void vine
      .ask<{ contexts: string[] }>("remove", { name: doomed })
      .then((r) => {
        ask(undefined);
        onDeleted(doomed, r.contexts);
      })
      .catch((err) => setError(String(err?.message ?? err)))
      .finally(() => setBusy(false));
  };

  return (
    <Card variant="outlined">
      <VStack gap="md">
        <VStack gap="xs">
          <Heading level={4} as="h2">Contexts in this browser</Heading>
          <Text tone="secondary">Each is a full copy, kept in this browser's storage for this site.</Text>
        </VStack>
        {contexts.length === 0 && <Text tone="muted">None yet.</Text>}
        {contexts.map((name) => (
          <VStack key={name} gap="sm">
            <Split align="center">
              <HStack gap="xs" align="center">
                <Text>{name}</Text>
                {name === current && (
                  <Badge tone="primary" variant="dot">
                    Showing
                  </Badge>
                )}
              </HStack>
              <HStack gap="xs">
                {name !== current && (
                  <Button variant="ghost" disabled={busy} onClick={() => onOpen(name)}>
                    Open
                  </Button>
                )}
                {!locked && doomed !== name && (
                  <Button variant="ghost" disabled={busy} onClick={() => ask(name)}>
                    <DeleteIcon /> Delete
                  </Button>
                )}
              </HStack>
            </Split>
            {doomed === name && (
              <form onSubmit={remove}>
                <Alert tone="warning" variant="tinted" title={`Delete ${name} from this browser?`}>
                  <VStack gap="sm">
                    <Text>
                      This deletes this browser's copy: its claims, questions and replies, its history and its join codes. It can't be undone. It does not leave the group: other members keep their copies and still list you
                      as a member. To get it back you would need a new join code from one of them. If no one else has joined, it is gone for good.
                    </Text>
                    <TextField label={`Type ${name} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} fullWidth autoComplete="off" />
                    {error && <Alert tone="error">{error}</Alert>}
                    <HStack gap="sm" justify="end">
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => ask(undefined)}>
                        Keep it
                      </Button>
                      <Button type="submit" variant="danger" pending={busy} disabled={busy || typed.trim() !== name}>
                        Delete from this browser
                      </Button>
                    </HStack>
                  </VStack>
                </Alert>
              </form>
            )}
          </VStack>
        ))}
      </VStack>
    </Card>
  );
}

/**
 * What the context on screen is for. An admin can change it, as update_context's `purpose` does on a machine,
 * and every member sees the change; anyone else reads it.
 */
export function AboutCard({ vine, context, description, admin, onChanged }: { vine: Vine; context: string; description?: string | null; admin: boolean; onChanged(): void }) {
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const edit = () => {
    setTyped(description ?? "");
    setError(undefined);
    setEditing(true);
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const params = describeParams(description, typed);
    if (!params) return setEditing(false);
    setBusy(true);
    setError(undefined);
    void vine
      .host(context, "describe_context", params)
      .then(() => {
        setEditing(false);
        onChanged();
      })
      .catch((err) => setError(String(err?.message ?? err)))
      .finally(() => setBusy(false));
  };

  return (
    <Card variant="outlined">
      <VStack gap="md">
        <VStack gap="xs">
          <Heading level={4} as="h2">About {context}</Heading>
          <Text tone="secondary">What this context is for. Every member's agent keeps to it; with none, it saves all claims and questions.</Text>
        </VStack>
        {editing ? (
          <form onSubmit={save}>
            <VStack gap="sm">
              <Textarea label="Description" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={DESCRIPTION_MAX} rows={3} autoFocus fullWidth placeholder="What the group is working on, in a sentence or two" />
              {error && <Alert tone="error">{error}</Alert>}
              <HStack gap="sm" justify="end">
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button type="submit" pending={busy}>
                  Save
                </Button>
              </HStack>
            </VStack>
          </form>
        ) : (
          <Split align="center">
            <Text tone={description ? undefined : "muted"}>{description || "No description yet."}</Text>
            {admin && (
              <Button variant="secondary" onClick={edit}>
                <EditIcon /> Edit
              </Button>
            )}
          </Split>
        )}
        {!admin && <Text tone="muted">Only an admin can change it.</Text>}
      </VStack>
    </Card>
  );
}
