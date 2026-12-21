// What changes on a phone-width screen: rows that hold a field and a button
// stack.
import { HStack } from "@squonkstack/ui/hstack";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState, type ReactNode } from "react";

const NARROW = "(max-width: 520px)";

/** Whether the page is as narrow as a phone held upright. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** A field with its button beside it, or under it where there isn't the room. `stack`: always under it, as in a small dialog. */
export function FieldRow({ children, stack }: { children: ReactNode; stack?: boolean }) {
  const narrow = useNarrow();
  if (!narrow && !stack)
    return (
      <HStack gap="sm" align="end">
        {children}
      </HStack>
    );
  const [field, ...rest] = Array.isArray(children) ? children : [children];
  return (
    <VStack gap="sm">
      {field}
      <HStack gap="sm" justify="end">
        {rest}
      </HStack>
    </VStack>
  );
}
