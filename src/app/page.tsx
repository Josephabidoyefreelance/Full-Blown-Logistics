import JaadPublicAnalytics from "@/components/jaad-public-analytics";
import Homepage from "@/components/homepage/Homepage";

import { SITE_URL, organization, publicMetadata } from "@/lib/jaad-public-seo";
import JaadPublicJsonLd from "@/components/jaad-public-jsonld";

export const metadata = publicMetadata("/", "JAAD Logistics | Haulage & Freight in Nigeria", "JAAD Logistics coordinates commercial freight, haulage, delivery and shipment communication in Nigeria. Explore our logistics services and JAAD CRM software.", "/haulage-freight.jpg");

export default function HomePage() {
  return <><JaadPublicJsonLd data={{ "@context": "https://schema.org", "@graph": [organization, { "@type": "WebSite", "@id": SITE_URL + "/#website", name: "JAAD Logistics", url: SITE_URL, publisher: { "@id": organization["@id"] } }] }} /><Homepage /><JaadPublicAnalytics /></>;
}
