// What an admin types for a group's email domains: words split at commas,
// spaces and lines, a leading @ dropped, lower case, each once. The hub
// checks each one again; this only turns what was typed into the list.
export const parseDomains = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((word) => word.replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  ),
];

export const formatDomains = (domains: readonly string[]) => domains.join(', ');
