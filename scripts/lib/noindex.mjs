// @ts-check
/**
 * A test server open on the internet must not turn up in Google (ED-104). With `SEARCH_NOINDEX=true` the static servers
 * of the web app, the website and the docs add this header to every answer. robots.txt stays as it is on purpose: a
 * search engine that may not read a page never sees the header and can still list the page's bare address.
 *
 * @param {string | undefined} value  the variable; anything but `true` is off
 * @returns {Record<string, string>}
 */
export function noindexHeaders(value) {
  return value?.trim().toLowerCase() === 'true' ? { 'x-robots-tag': 'noindex, nofollow' } : {};
}
