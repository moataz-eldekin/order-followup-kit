import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // OCR, PDF rendering and image tools load native code and worker scripts from node_modules.
  serverExternalPackages: ["tesseract.js", "pdf-to-img", "pdfjs-dist", "@napi-rs/canvas", "sharp"],
  // Bundle the sample charts and the OCR model read at runtime.
  // On a serverless host, tesseract.js starts its OCR worker from a file path, so the tracer misses
  // the worker's own files and dependencies; list them here too.
  outputFileTracingIncludes: {
    "/**/*": [
      "./test-data/**/*",
      "./config/**/*",
      "./node_modules/@tesseract.js-data/eng/**/*",
      "./node_modules/tesseract.js/**/*",
      "./node_modules/tesseract.js-core/**/*",
      "./node_modules/bmp-js/**/*",
      "./node_modules/idb-keyval/**/*",
      "./node_modules/is-url/**/*",
      "./node_modules/node-fetch/**/*",
      "./node_modules/whatwg-url/**/*",
      "./node_modules/tr46/**/*",
      "./node_modules/webidl-conversions/**/*",
      "./node_modules/regenerator-runtime/**/*",
      "./node_modules/wasm-feature-detect/**/*",
      "./node_modules/zlibjs/**/*",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
