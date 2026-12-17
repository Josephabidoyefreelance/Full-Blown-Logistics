import { PublicHeader, PublicFooter } from "@/components/homepage/PublicSiteChrome";

export default function CareersLayout({
    children
}: {
    children: React.ReactNode
}) {
    return (
        <div className="jaad-home">
            <PublicHeader />
            <div className="jaad-careers-content">
                {children}
            </div>
            <PublicFooter />
        </div>
    );
}