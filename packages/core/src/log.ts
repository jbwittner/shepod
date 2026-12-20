/** Writes one JSON log line on stdout, where Docker and Kubernetes collect it. */
export function log(
  level: "info" | "warn" | "error",
  msg: string,
  fields: Record<string, unknown> = {},
): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));
}
