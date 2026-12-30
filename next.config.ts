import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

const isDesktopBuild = process.env.SUSI_DESKTOP_BUILD === '1';
const isProd = process.env.NODE_ENV === 'production';

const cspHeader = `
  default-src 'self';
  script-src 'self' 'unsafe-inline' ${isProd ? '' : "'unsafe-eval'"};
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  img-src 'self' blob: data: https://*.supabase.co https://images.unsplash.com https://api.dicebear.com;
  font-src 'self' https://fonts.gstatic.com;
  connect-src 'self' https://*.supabase.co wss://*.supabase.co wss://generativelanguage.googleapis.com ws://localhost:* http://localhost:*;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  ${isProd && !isDesktopBuild ? 'upgrade-insecure-requests;' : ''}
`.replace(/\s{2,}/g, ' ').trim();

const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: cspHeader,
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)',
  },
  ...(isProd && !isDesktopBuild
    ? [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=31536000; includeSubDomains; preload',
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // The version that people see in the header. Next.js always runs from the project folder.
  env: { NEXT_PUBLIC_APP_VERSION: JSON.parse(readFileSync('package.json', 'utf8')).version },
  ...(isDesktopBuild ? { distDir: '.next-desktop' } : {}),
  // The cache on disk is left damaged when the dev server is closed abruptly. Every page then answers with error 500.
  // A release is built without a cache too, so that nothing of an older build can get into it.
  experimental: { turbopackFileSystemCacheForDev: false, turbopackFileSystemCacheForBuild: false },
  outputFileTracingExcludes: {
    '/*': ['./.git/**/*', './.cache/**/*', './scratch/**/*', './src-tauri/**/*', './agent-town/**/*', './docs/**/*', './*.msi', './*.exe'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
