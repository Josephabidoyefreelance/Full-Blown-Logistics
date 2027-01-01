"use client";

import Link from "next/link";
import PolicyPdfLink from "@/components/PolicyPdfLink";

export function PublicHeader() {
    return (
        <header className="jaad-header">
        <nav className="jaad-wrap jaad-nav" aria-label="Main navigation">
          <a href="/#top" className="jaad-logo-link" aria-label="JAAD home"><img className="jaad-logo" src="/jaad-logo.png" alt="JAAD logo" /></a>
          <button className="jaad-menu" type="button" onClick={() => document.querySelector('.jaad-navlinks')?.classList.toggle('open')} aria-label="Toggle navigation">Menu</button>
          <div className="jaad-navlinks">
            <a href="/#services">Services</a><a href="/#about">About Us</a><Link href="/careers">Careers</Link><details className="jaad-products-menu"><summary>Products <span aria-hidden="true">▾</span></summary><div className="jaad-products-dropdown"><Link href="/erp">ERP &amp; CRM</Link></div></details>
          </div>
          <div className="jaad-nav-actions">
  <a className="jaad-nav-cta" href="/#contact">Talk to our team</a>
</div>
        </nav>
      </header>
    );
}

export function PublicFooter() {
    return (
        <footer className="jaad-footer"><div className="jaad-wrap"><div className="jaad-footer-grid"><div className="jaad-footer-about"><img className="jaad-footer-brand" src="/jaad-logo.png" alt="JAAD logo"/><p>Logistics services for businesses that need goods moved, deliveries coordinated and customers kept informed.</p><div className="jaad-footer-contact"><a href="mailto:support@jaadlogistics.com" aria-label="Email JAAD"><img className="jaad-contact-logo" src="/email.png?v=704f143" alt="" aria-hidden="true"/><span>support@jaadlogistics.com</span></a><a href="https://wa.me/2347075688573" target="_blank" rel="noreferrer" aria-label="WhatsApp JAAD"><img className="jaad-contact-logo" src="/whatsapp.png?v=704f143" alt="" aria-hidden="true"/><span>WhatsApp</span></a><a href="https://www.instagram.com/jaadlogistics/" target="_blank" rel="noreferrer" aria-label="Instagram"><img className="jaad-contact-logo" src="/instagram.png?v=704f143" alt="" aria-hidden="true"/><span>Instagram</span></a><a href="tel:+2347075688573" aria-label="Call JAAD"><span className="jaad-contact-icon jaad-phone-icon" aria-hidden="true">☎</span><span>234-(707)-568-8573</span></a></div></div><div><h3>LOGISTICS</h3><ul><li><a href="/services/haulage-freight">Haulage &amp; freight</a></li><li><a href="/services/delivery-coordination">Delivery coordination</a></li><li><a href="/services/shipment-visibility">Shipment visibility</a></li><li><a href="/services/business-logistics-support">Business logistics support</a></li><li><a href="/#contact">Discuss a service</a></li></ul></div><div><h3>BUSINESS SOFTWARE</h3><ul><li><Link href="/erp">ERP &amp; CRM overview</Link></li><li><Link href="/customer/signup">Create customer account</Link></li><li><a href="mailto:support@jaadlogistics.com">Product enquiries</a></li></ul></div><div><h3>COMPANY</h3><ul><li><a href="/#about">About Us</a></li><li><a href="/careers">Careers</a></li><li><Link className="jaad-admin-access" href="/admin/login" aria-label="Admin login" title="Admin login"><span aria-hidden="true">•</span></Link></li></ul></div></div><div className="jaad-footer-bottom"><span>© 2026 JAAD Logistics. All rights reserved.</span><div className="jaad-footer-legal"><PolicyPdfLink title="Privacy policy" href="/privacy-policy" /><PolicyPdfLink title="Terms & conditions" href="/terms-of-service" /><PolicyPdfLink title="User agreement" href="/user-agreement" /><PolicyPdfLink title="Cookie policy" href="/cookie-policy" /><PolicyPdfLink title="Customer protection" href="/customer-protection" /><PolicyPdfLink title="Data processing addendum" href="/data-processing-addendum" /></div></div></div></footer>
    );
}