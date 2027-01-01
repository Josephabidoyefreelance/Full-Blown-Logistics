import type { Metadata } from "next";

export const SITE_URL = "https://www.jaadlogistics.com";
export const SERVICES = [
  {
    slug: "haulage-freight",
    title: "Haulage and freight transportation",
    searchTitle: "Haulage & Freight Transportation in Nigeria | JAAD Logistics",
    description: "Discuss commercial cargo movement, freight transportation and collection-to-delivery coordination with JAAD Logistics in Nigeria.",
    image: "/haulage-freight.jpg",
    paragraphs: [
      "JAAD Logistics helps businesses coordinate the movement of commercial goods, from collection through to delivery. Tell us where your goods are located, where they need to go and when they must arrive.",
      "For a haulage enquiry, provide the cargo type, quantity, dimensions or weight where known, pickup and delivery locations, and any handling requirements. Our team can discuss suitable transport arrangements and availability with you.",
      "Whether you are arranging a one-off movement or coordinating recurring freight, contact our team to discuss your route and operational needs.",
    ],
  },
  {
    slug: "delivery-coordination",
    title: "Delivery coordination",
    searchTitle: "Delivery Coordination Services in Nigeria | JAAD Logistics",
    description: "Coordinate dispatch, collection, delivery handovers and customer communication with JAAD Logistics.",
    image: "/delivery-coordination.jpg",
    paragraphs: [
      "Delivery coordination brings the people involved in a shipment together around collection, dispatch and handover. JAAD Logistics helps businesses plan the communication and practical arrangements that support delivery.",
      "When discussing a delivery, share the collection address, destination, preferred pickup and delivery windows, contact details and any site access instructions.",
      "Our team can discuss how to organise the movement and how to keep the relevant parties informed throughout the delivery process.",
    ],
  },
  {
    slug: "shipment-visibility",
    title: "Shipment visibility",
    searchTitle: "Shipment Visibility & Delivery Updates | JAAD Logistics",
    description: "Keep customers and operational teams informed about shipment progress, delivery updates and handovers with JAAD Logistics.",
    image: "/shipment-visibility.jpg",
    paragraphs: [
      "Clear shipment communication helps businesses understand what is happening between collection and delivery. JAAD Logistics supports conversations around shipment movement and status.",
      "To discuss an existing shipment, provide your booking or tracking reference if available, the route and the information you need. Our team can help discuss the appropriate next step.",
      "Businesses looking for a separate digital platform to organise shipment records and operational updates can also explore JAAD CRM and ERP.",
    ],
  },
  {
    slug: "business-logistics-support",
    title: "Business logistics support",
    searchTitle: "Business Logistics & Transport Support in Nigeria | JAAD Logistics",
    description: "Discuss business transport needs, cargo routes, delivery coordination and recurring logistics requirements with JAAD Logistics.",
    image: "/business-logistics-support.jpg",
    paragraphs: [
      "JAAD Logistics works with businesses that need practical support for the movement of goods and communication around their operations.",
      "For recurring transport needs, tell us about the locations you serve, cargo volumes, delivery frequency and any customer communication requirements. We can discuss your requirements and the possible arrangements.",
      "If your business also needs tools for customers, fleet, warehouse, finance and operational records, JAAD CRM is available as a separate software product.",
    ],
  },
] as const;

export const PUBLIC_INDEX_PATHS = ["/", "/erp", "/careers", ...SERVICES.map(service => "/services/" + service.slug)];

export function publicMetadata(path: string, title: string, description: string, image = "/jaad-logo.png"): Metadata {
  const url = new URL(path, SITE_URL).href;
  return {
    title, description,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: "JAAD Logistics", title, description, url, images: [new URL(image, SITE_URL).href] },
    twitter: { card: "summary", title, description, images: [new URL(image, SITE_URL).href] },
  };
}

export const organization = {
  "@type": "Organization",
  "@id": SITE_URL + "/#organization",
  name: "JAAD Logistics",
  url: SITE_URL,
  logo: SITE_URL + "/jaad-logo.png",
  email: "support@jaadlogistics.com",
  telephone: "+2347075688573",
  areaServed: { "@type": "Country", name: "Nigeria" },
};
