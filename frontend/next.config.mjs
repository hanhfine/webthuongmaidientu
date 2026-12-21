/** @type {import('next').NextConfig} */
const rawBackendUrl = (process.env.BACKEND_URL || 'http://localhost:4000').trim().replace(/\/+$/, '');
const backendUrl = /^https?:\/\//i.test(rawBackendUrl) ? rawBackendUrl : `https://${rawBackendUrl}`;

const extraDevOrigins = (process.env.ALLOWED_DEV_ORIGINS || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

const nextConfig = {
  // Tối ưu tree-shaking cho gói icon và animation để giảm mạnh thời gian biên dịch và bundle
  experimental: {
    optimizePackageImports: ['lucide-react', 'framer-motion'],
  },
  // Cho phép domain cục bộ và domain bổ sung từ biến môi trường ALLOWED_DEV_ORIGINS khi chạy dev
  allowedDevOrigins: Array.from(
    new Set(['localhost', '127.0.0.1', ...extraDevOrigins]),
  ),
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '4000',
        pathname: '/api/images/**',
      },
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
};

export default nextConfig;
