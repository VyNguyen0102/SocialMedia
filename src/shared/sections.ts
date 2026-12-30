/** Top-level sections, in sidebar order. The ids are also the route names. */
export const SECTIONS = ['accounts', 'posts', 'calendar', 'media', 'settings'] as const;

export type Section = (typeof SECTIONS)[number];

export function isSection(value: unknown): value is Section {
  return (SECTIONS as readonly unknown[]).includes(value);
}
