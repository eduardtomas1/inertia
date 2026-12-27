/**
 * Read-only Git history and blame. The author and committer fields never
 * carry email addresses; names, dates and subjects are bounded by the
 * runtime before they cross the process boundary. A commit body is passed
 * through as written, so trailers such as Signed-off-by keep any address the
 * author put there.
 */
export const GIT_HISTORY_LIMITS = {
  logPageDefault: 50,
  logPageMax: 100,
  commitBodyBytes: 8 * 1024,
  commitFiles: 500,
  commitDiffBytes: 256 * 1024,
  blameLinesPerPage: 2_000,
  subjectCharacters: 1_000,
  authorNameCharacters: 256,
  cursorCharacters: 256,
} as const;
