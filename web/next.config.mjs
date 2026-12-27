/** @type {import('next').NextConfig} */
const nextConfig = {
  // The whole site is private: nothing here should ever be crawled or cached
  // by a search engine or a shared proxy.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive, nosnippet' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cache-Control', value: 'private, no-store' }
        ]
      }
    ];
  }
};

export default nextConfig;
