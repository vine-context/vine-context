// Colour for the terminal, from the terminal's own 16 colours so it suits any
// theme. Off for NO_COLOR, TERM=dumb, and anything that isn't a terminal.
//
// @clack/prompts is bundled with this in place of node:util's styleText
// (tsup.config.ts), which Node 20 has only from 20.12 and which ignores
// NO_COLOR in some versions.

import { inspect, stripVTControlCharacters } from "node:util";

export { stripVTControlCharacters };

export const colourOn = (stream: { isTTY?: boolean } = process.stdout, env: NodeJS.ProcessEnv = process.env): boolean =>
  Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== "dumb";

export function styleText(format: string | string[], text: string, _options?: unknown): string {
  if (!colourOn()) return text;
  return [format].flat().reduceRight((t, f) => {
    const [on, off] = (inspect.colors as Record<string, [number, number] | undefined>)[f] ?? [0, 0];
    return `\x1b[${on}m${t}\x1b[${off}m`;
  }, text);
}
