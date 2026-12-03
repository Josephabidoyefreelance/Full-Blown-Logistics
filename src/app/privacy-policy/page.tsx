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
    <main className="min-h-screen bg-white text-neutral-900">
      <header className="w-full bg-black border-b-4 border-red-600 py-5">
        <a href="/" className="flex justify-center">
          <img
            src="/jaad-logo.png"
            alt="JAAD Logistics"
            className="h-24 w-auto object-contain"
          />
        </a>
      </header>

      <article className="mx-auto max-w-4xl px-6 py-10 sm:px-12">
        <h1 className="mb-8 text-3xl font-bold text-red-700">
          Privacy Policy
        </h1>

        {PRIVACY_POLICY.blocks.map((block, i) =>
          block.type === 'h' || /^\d+(?:\.\d+)*\.?\s+\S/.test(block.text)
            ? <h2 key={i} className="mt-8 mb-3 text-xl font-bold text-red-700">
                <JaadBrandText text={block.text} />
              </h2>
            : <p key={i} className="mb-4 whitespace-pre-line leading-relaxed text-justify break-words">
                <JaadBrandText text={block.text} />
              </p>
        )}

        <div className="mt-8 flex flex-wrap gap-4 border-t pt-6">
          <a className="font-semibold underline"
             href="/documents/JAAD-LOGISTICS-Privacy-Policy.pdf">
            Download Privacy Policy PDF
          </a>
          <a className="underline"
             href="https://myaccount.google.com/connections">
            Manage Google access
          </a>
          <a className="underline"
             href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API policy
          </a>
        </div>
      </article>
    </main>
  );
}