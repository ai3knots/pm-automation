/** The time zone that decides what "today" is. Defaults to the server's own. */
export function businessTimeZone() {
  return process.env.BUSINESS_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;
}
