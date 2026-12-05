import { JaadBrandText } from '@/components/JaadBrandText';
import type { Metadata } from 'next';
import { PRIVACY_POLICY } from '@/lib/privacy-policy';

export const metadata: Metadata = {
  title: 'Privacy Policy | JAAD Logistics',
  description: 'JAAD ERP privacy policy and Google user data disclosures',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/privacy-policy'
  }
};

export default function PrivacyPolicyPage() {
  return (
    <main style={{
      minHeight: '100vh',
      background: '#e8e8e8',
      padding: '20px 0',
      color: '#111'
    }}>
      <article style={{
        width: '100%',
        maxWidth: 794,
        margin: '0 auto',
        background: '#fff',
        boxShadow: '0 2px 12px rgba(0,0,0,.12)',
        fontFamily: 'Arial, Helvetica, sans-serif'
      }}>


        <div className="px-6 py-8 sm:px-12">
          <h1 className="mb-8 text-center text-2xl font-bold text-black">
            PRIVACY POLICY
          </h1>

          {PRIVACY_POLICY.blocks.map((block, i) =>
            block.type === 'h' || /^\d+(?:\.\d+)*\.?\s+\S/.test(block.text)
              ? <h2 key={i} className="mt-6 mb-3 text-base font-bold text-red-700">
                  <JaadBrandText text={block.text} />
                </h2>
              : <p key={i} className="mb-4 whitespace-pre-line leading-relaxed text-justify break-words text-sm">
                  <JaadBrandText text={block.text} />
                </p>
          )}

          <div className="mt-8 flex flex-wrap gap-4 border-t pt-6 text-sm">
            <a className="underline"
               href="https://myaccount.google.com/connections">
              Manage Google access
            </a>

            <a className="underline"
               href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API policy
            </a>
          </div>
        </div>
      </article>
    </main>
  );
}