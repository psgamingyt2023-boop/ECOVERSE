/* Nothing on this site is for a search engine: every page needs a login. */
export default function robots() {
  return {
    rules: [{ userAgent: '*', disallow: '/' }],
    sitemap: null
  };
}
