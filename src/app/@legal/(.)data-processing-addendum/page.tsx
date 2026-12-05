import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/data-processing-addendum/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="Data Processing Addendum" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}