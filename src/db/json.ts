/** SQL that turns a timestamptz column into an ISO 8601 UTC string, for use in JSON. */
export const isoTime = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
