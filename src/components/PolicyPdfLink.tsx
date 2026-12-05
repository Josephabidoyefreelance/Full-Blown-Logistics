import Link from "next/link";

type Props = {
  title: string;
  href: string;
  className?: string;
};

export default function PolicyPdfLink({
  title,
  href,
  className = ""
}: Props) {
  const destination = href.replace(
    /^\/documents\/JAAD-LOGISTICS-(.+)\.pdf$/i,
    (_, name: string) => "/" + name.toLowerCase()
  );

  return (
    <Link
      href={destination}
      className={className}
      style={{ textDecoration: "underline" }}
      scroll={false}
    >
      {title}
    </Link>
  );
}