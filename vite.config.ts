import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
      "/uploads": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
      // The public portals are served by the API, not by this dev server, and
      // their links are built from location.origin — which is this dev server.
      // Without these the paths hit Vite's SPA fallback and React renders its
      // own 404: the same gap the matching blocks in nginx/nerve.conf close in
      // production.
      "/casting": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
      "/request": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
      // Dynamic QR resolver: a scanned code hits /q/{token} on the API, not the
      // SPA. Mirrors the nginx /q/ block in production (see nginx/nerve.conf).
      // Anchored regex: a bare "/q" key is a PREFIX match and would also swallow
      // the SPA's own /qr route (a refresh on /qr then hit Express → 404).
      "^/q/": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
      // Connected AI applications (MCP): the same three addresses nginx routes
      // in production (see nginx/nerve.conf). The gateway is `npm run dev:mcp`.
      "/.well-known/oauth-authorization-server": {
        target: "http://127.0.0.1:3001",
        changeOrigin: false,
      },
      "/.well-known/oauth-protected-resource": {
        target: "http://127.0.0.1:3002",
        changeOrigin: false,
      },
      "/mcp": {
        target: "http://127.0.0.1:3002",
        changeOrigin: false,
      },
    },
    hmr: {
      overlay: false,
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
}));
