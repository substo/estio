/** @type {import('next').NextConfig} */
const nextConfig = {
  // Add logging to see if config loads
  onDemandEntries: {
    // Make sure entries are not disposed too quickly
    maxInactiveAge: 60 * 1000,
    pagesBufferLength: 5,
  },
  transpilePackages: ['@tiptap/extension-history', '@tiptap/pm'],
  serverExternalPackages: ['bullmq', 'puppeteer', 'playwright-extra', 'puppeteer-extra-plugin-stealth'],


  images: {
    remotePatterns: [{
      protocol: 'https',
      hostname: 'images.unsplash.com',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'seo-heist.s3.amazonaws.com',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'github.com',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'ansubkhan.com',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'utfs.io',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'imagedelivery.net',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'placehold.co',
      port: '',
    }, {
      protocol: 'https',
      hostname: 'ajamigroup.notion.site',
      port: '',
      pathname: '/**'
    }, {
      protocol: 'https',
      hostname: 'www.downtowncyprus.com',
      port: '',
      pathname: '/**'
    }],
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  experimental: {
    // serverActions is enabled by default in Next.js 15.
    // bodySizeLimit currently removed to test stability. Default is 1MB.
    // Knowledge intake accepts 5,000,000 bytes of UTF-8 plus worst-case JSON escaping.
    middlewareClientMaxBodySize: 30_001_024,
  },

  // Keep the normal trailing-slash redirect, except for /sites (including
  // percent-encoded spellings). That path must reach the middleware 404.
  skipTrailingSlashRedirect: true,
  async redirects() {
    return [{
      source: '/:path((?!(?:[sS]|%73|%53)(?:[iI]|%69|%49)(?:[tT]|%74|%54)(?:[eE]|%65|%45)(?:[sS]|%73|%53)(?:/|%2[fF]|$)).+)/',
      destination: '/:path',
      permanent: true,
    }];
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [

          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'self' https://*.gohighlevel.com https://*.leadconnectorhq.com https://app.gohighlevel.com;",
          },
        ],
      },
    ];
  },

  typescript: {
    ignoreBuildErrors: true,
  },
  webpack: (config, { dev, isServer, nextRuntime } = {}) => {
    // Generate the owner diagram from the exact sources being compiled. No
    // generated checkout files and no source tree access on the live server.
    if (isServer && nextRuntime !== "edge") config.module.rules.push({
      test: /[\\/]lib[\\/]build[\\/]architecture-source\.json$/,
      type: "json",
      use: [require.resolve("./scripts/build/source-graph.cjs")],
    });
    // The full server pack alone costs 3.57 GB on the 8 GiB release Mac.
    // Avoid serializing that graph under swap pressure. Retain the client cache.
    const smallRelease = process.env.ESTIO_RELEASE_BUILD === '1' &&
      require('node:os').totalmem() <= 8 * 1024 ** 3;
    if (dev === false && (process.env.ESTIO_SKIP_WEBPACK_CACHE === '1' || (smallRelease && isServer))) {
      config.cache = false;
    }
    config.resolve.alias = {
      ...config.resolve.alias,
      '@tiptap/pm/history': 'prosemirror-history',
      '@tiptap/pm/state': 'prosemirror-state',
      '@tiptap/pm/view': 'prosemirror-view',
      '@tiptap/pm/model': 'prosemirror-model',
      '@tiptap/pm/transform': 'prosemirror-transform',
      '@tiptap/pm/commands': 'prosemirror-commands',
      '@tiptap/pm/schema-list': 'prosemirror-schema-list',
      '@tiptap/pm/dropcursor': 'prosemirror-dropcursor',
      '@tiptap/pm/gapcursor': 'prosemirror-gapcursor',
      '@tiptap/pm/keymap': 'prosemirror-keymap',
      '@tiptap/pm/inputrules': 'prosemirror-inputrules',
    };
    return config;
  },
};
module.exports = nextConfig;
