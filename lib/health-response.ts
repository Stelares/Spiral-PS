/**
 * Reads an /api/health answer in the browser. The route answers 503
 * when a dependency is down, with the same body as a 200, so the
 * body decides: a valid report is shown as it is, and only a missing
 * or foreign body means the service could not be reached.
 */
import type { PublicHealthView } from "./health-check";

export function readHealthReport(body: unknown): PublicHealthView | null {
  if (!body || typeof body !== "object") return null;
  const report = body as Partial<PublicHealthView>;
  if (report.status !== "healthy" && report.status !== "degraded") return null;
  if (!report.checks || typeof report.timestamp !== "string") return null;
  return report as PublicHealthView;
}
