"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

const MEASUREMENT_ID = "G-Q1Q52TCKXQ";
const CONSENT_KEY = "jaad.analytics.preference.v1";
const BASE_URL = "https://www.jaadlogistics.com";

const PUBLIC_TITLES: Readonly<Record<string, string>> = {
  "/": "JAAD Logistics",
  "/erp": "JAAD CRM",
  "/careers": "JAAD Logistics Careers",
  "/services/haulage-freight": "Haulage and freight",
  "/services/delivery-coordination": "Delivery coordination",
  "/services/shipment-visibility": "Shipment visibility",
  "/services/business-logistics-support": "Business logistics support",
};

type Preference = "allow" | "decline" | "unset";
function readPreference(): Preference {
  try {
    const value = window.localStorage.getItem(CONSENT_KEY);
    return value === "allow" || value === "decline" ? value : "unset";
  } catch { return "unset"; }
}

export function publicAnalyticsDocument(path: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(PUBLIC_TITLES, path)) return null;
  const page = { page_location: BASE_URL + path, page_title: PUBLIC_TITLES[path], page_referrer: "" };
  // All interpolated values are fixed constants or selected from the exact public allowlist.
  // The parent URL, query string, hash, form data and user identity are never forwarded.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>JAAD public analytics</title>
<script>
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
gtag('js',new Date());
gtag('config',${JSON.stringify(MEASUREMENT_ID)},Object.assign({send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false},${JSON.stringify(page)}));
gtag('event','page_view',Object.assign({send_to:${JSON.stringify(MEASUREMENT_ID)}},${JSON.stringify(page)}));
</script>
<script async referrerpolicy="no-referrer" src="https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}"></script>
</head><body></body></html>`;
}

export default function JaadPublicAnalytics() {
  const path = usePathname();
  const [preference, setPreference] = useState<Preference | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [production, setProduction] = useState(false);
  useEffect(() => {
    setProduction(window.location.protocol === "https:" &&
      (window.location.hostname === "www.jaadlogistics.com" || window.location.hostname === "jaadlogistics.com"));
    const sync = () => setPreference(readPreference());
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  const doc = path ? publicAnalyticsDocument(path) : null;
  // Never render a tag or consent control on non-listed routes, including login,
  // customer dashboards, admin, applications, surveys and payment flows.
  if (!production || doc === null || preference === null) return null;
  const choose = (value: Exclude<Preference, "unset">) => {
    try { window.localStorage.setItem(CONSENT_KEY, value); } catch { /* use this page's choice only */ }
    setPreference(value);
    setExpanded(false);
  };
  const asking = preference === "unset" || expanded;

  return (
    <>
      {/* The tag runs in a disposable document, not the SPA's global window.
          On route exit or consent withdrawal React removes its entire browsing context. */}
      {preference === "allow" && (
        <iframe key={path} title="Optional public page analytics" srcDoc={doc}
          sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
          hidden tabIndex={-1} aria-hidden="true" />
      )}
      <div aria-label="Website analytics preferences" style={{
        fontFamily: "Arial, sans-serif", background: "#080808", color: "#e2e2e2",
        borderTop: "1px solid #292929", padding: "10px 16px", textAlign: "center",
        fontSize: 12, lineHeight: 1.5,
      }}>
        {asking ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
            <span>Allow optional Google Analytics cookies to help us measure visits to public pages?</span>
            <a href="/cookie-policy" style={{ color: "#fca5a5", textDecoration: "underline" }}>Cookie policy</a>
            <button type="button" onClick={() => choose("allow")} style={{ border: "1px solid #a3a3a3", borderRadius: 4, padding: "6px 12px", color: "#fff", background: "#252525" }}>Allow analytics</button>
            <button type="button" onClick={() => choose("decline")} style={{ border: "1px solid #a3a3a3", borderRadius: 4, padding: "6px 12px", color: "#fff", background: "#252525" }}>Decline analytics</button>
          </div>
        ) : (
          <button type="button" onClick={() => setExpanded(true)} style={{ color: "#ddd", textDecoration: "underline", background: "transparent" }}>Analytics preferences</button>
        )}
      </div>
    </>
  );
}
