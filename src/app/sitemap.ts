import type { MetadataRoute } from "next";
import { SITE_URL, PUBLIC_INDEX_PATHS } from "@/lib/jaad-public-seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_INDEX_PATHS.map(path => ({ url: new URL(path, SITE_URL).href }));
}
