/**
 * The Cloud Monitoring filter for this service's own request count (the admin Overview's usage numbers).
 *
 * Cloud Run puts the name of the running service in the K_SERVICE variable of every container. Reading it there
 * means a copy of this server deployed under any name measures itself and never another service.
 *
 * Returns null when the variable is unset (a server that is not on Cloud Run has no such metric) or is not a
 * service name. The value goes into a quoted filter, so nothing but lowercase letters, digits and hyphens is
 * accepted: a letter first, no hyphen last, 63 characters at most.
 */
export function requestCountFilter(env: Record<string, string | undefined>): string | null {
  const service = env.K_SERVICE ?? '';
  if (!/^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(service)) return null;
  return `metric.type = "run.googleapis.com/request_count" AND resource.labels.service_name = "${service}"`;
}
