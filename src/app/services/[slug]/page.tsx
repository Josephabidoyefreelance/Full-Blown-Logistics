import JaadPublicAnalytics from "@/components/jaad-public-analytics";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicHeader, PublicFooter } from "@/components/homepage/PublicSiteChrome";
import JaadPublicJsonLd from "@/components/jaad-public-jsonld";
import { SERVICES, SITE_URL, organization, publicMetadata } from "@/lib/jaad-public-seo";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export function generateStaticParams() { return SERVICES.map(s => ({ slug: s.slug })); }
async function getService(params: Props["params"]) {
  const { slug } = await params;
  const service = SERVICES.find(s => s.slug === slug);
  if (!service) notFound();
  return service;
}
export async function generateMetadata({ params }: Props) {
  const s = await getService(params);
  return publicMetadata("/services/" + s.slug, s.searchTitle, s.description, s.image);
}
export default async function ServicePage({ params }: Props) {
  const s = await getService(params);
  return <main className="jaad-home" style={{ minHeight: "100vh", color: "#f5f5f5", background: "#080808" }}>
    <PublicHeader />
    <JaadPublicJsonLd data={{ "@context": "https://schema.org", "@type": "Service", name: s.title, description: s.description, url: SITE_URL + "/services/" + s.slug, provider: organization, areaServed: { "@type": "Country", name: "Nigeria" } }} />
    <section className="jaad-wrap" style={{ padding: "72px 0", maxWidth: 1000 }}>
      <Link href="/#services" style={{ color: "#ef4444" }}>← All logistics services</Link>
      <h1 style={{ fontSize: "clamp(32px,5vw,56px)", margin: "22px 0", lineHeight: 1.1, fontWeight: 800 }}>{s.title}</h1>
      <p style={{ fontSize: 18, color: "#dedede", maxWidth: 760, lineHeight: 1.7 }}>{s.description}</p>
      <img src={s.image} alt={s.title + " – JAAD Logistics"} style={{ display: "block", width: "100%", maxHeight: 350, objectFit: "cover", borderRadius: 8, margin: "28px 0" }} />
      {s.paragraphs.map(p => <p key={p} style={{ fontSize: 16, lineHeight: 1.8, maxWidth: 800, margin: "18px 0", color: "#ddd" }}>{p}</p>)}
      <div className="jaad-actions" style={{ margin: "30px 0" }}><a className="jaad-btn jaad-btn-red" href="/#contact">Talk to our team</a><Link className="jaad-btn jaad-btn-outline" href="/erp">Explore JAAD CRM</Link></div>
      <h2 style={{ fontSize: 23, marginTop: 44, marginBottom: 18 }}>Other logistics services</h2>
      <ul style={{ display: "grid", gap: 14, fontSize: 16 }}>{SERVICES.filter(other => other.slug !== s.slug).map(other => <li key={other.slug}><Link href={"/services/" + other.slug}>{other.title} →</Link></li>)}</ul>
    </section>
    <PublicFooter />
    <JaadPublicAnalytics />
  </main>;
}
