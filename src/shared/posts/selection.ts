/** Accounts chosen in the post editor, by hand or through tags. */
export interface TargetSelection {
  manual: string[];
  /** Tag id -> the accounts it had when it was picked. */
  tags: Record<string, string[]>;
}

export function selectedAccounts({ manual, tags }: TargetSelection): string[] {
  return [...new Set([...manual, ...Object.values(tags).flat()])];
}

export function addTag(
  selection: TargetSelection,
  tagId: string,
  accountIds: string[],
): TargetSelection {
  return { ...selection, tags: { ...selection.tags, [tagId]: accountIds } };
}

/** Accounts stay selected if they were picked by hand or belong to another picked tag. */
export function removeTag({ manual, tags }: TargetSelection, tagId: string): TargetSelection {
  return { manual, tags: Object.fromEntries(Object.entries(tags).filter(([id]) => id !== tagId)) };
}

export function setAccount(
  { manual, tags }: TargetSelection,
  accountId: string,
  selected: boolean,
): TargetSelection {
  if (selected) return { manual: [...manual, accountId], tags };
  const without = (ids: string[]): string[] => ids.filter((id) => id !== accountId);
  return {
    manual: without(manual),
    tags: Object.fromEntries(Object.entries(tags).map(([id, ids]) => [id, without(ids)])),
  };
}
