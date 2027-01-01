import type { Metadata } from "next";
import "./globals.css";
import "./jaad-homepage.css";



export const metadata: Metadata = {
  title: "JAAD Logistics ERP",
  description: "Operations ERP for JAAD Logistics",
  metadataBase: new URL("https://www.jaadlogistics.com"),
  // Protected and duplicate routes are not search landing pages.
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
  legal,
}: Readonly<{
  children: React.ReactNode;
  legal: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased" style={{ backgroundColor: "#171717", colorScheme: "dark" }}>
      <body className="min-h-full flex flex-col font-sans" style={{ backgroundColor: "#171717" }}>{children}{legal}</body>
    </html>
  );
}
