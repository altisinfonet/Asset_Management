// Types of migration-classifier.mjs (plain JavaScript so CI runs it without a build), for the unit tests.

export type Kind = 'expand' | 'contract' | 'data' | 'unknown';

export interface Statement {
  line: number;
  sk: string;
  bodies: string[];
  comments: string[];
  text: string;
}

export interface Result {
  migration: string;
  line: number;
  text: string;
  kind: Kind;
  reason: string;
  warnings: string[];
  marker: null | { type: 'contract' | 'compatible'; text: string };
  problems: string[];
}

export interface MigrationReport {
  id: string;
  file: string;
  enforced: boolean;
  transactional: boolean;
  results: Result[];
}

export const ENFORCED_AFTER: number;
export function splitStatements(sql: string): Statement[];
export function compareVersions(a: string, b: string): number;
export function checkContractMarker(
  text: string,
  migration: string,
  allIds: string[],
  releases: Map<string, Set<string>> | null,
): string[];
export function loadMigrationFiles(dir: string): Array<{ id: string; file: string; sql: string }>;
export function releasesFromGit(repoRoot: string): Map<string, Set<string>> | null;
export function classifyAll(
  files: Array<{ id: string; file: string; sql: string }>,
  opts?: { enforcedAfter?: number; releases?: () => Map<string, Set<string>> | null },
): MigrationReport[];
