export interface ReleaseEntry { version: string; title: string; body: string }
export function newest(changelog: string): ReleaseEntry | null;
export function nextTag(entry: ReleaseEntry, releases: { tag: string; body: string }[]): string | null;
