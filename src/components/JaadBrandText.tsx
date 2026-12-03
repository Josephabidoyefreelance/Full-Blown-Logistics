import { Fragment } from 'react';

export function JaadBrandText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s]+|www\.[^\s]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\bJAAD\b|\bLOGISTICS\b)/gi).map((part, i) => {
        if (/^JAAD$/i.test(part)) {
          return (
            <strong key={i} style={{ color: '#000000', fontWeight: 700 }}>
              {part}
            </strong>
          );
        }

        if (/^LOGISTICS$/i.test(part)) {
          return (
            <strong key={i} style={{ color: '#C8102E', fontWeight: 700 }}>
              {part}
            </strong>
          );
        }

        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}