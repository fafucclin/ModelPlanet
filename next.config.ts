import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  devIndicators: false,
  // The regular course service may remain online while the classroom is being built.
  distDir: process.env.FITLAB_WHEAT_BUILD === "1" ? ".next-wheat" : ".next",
};
export default nextConfig;
