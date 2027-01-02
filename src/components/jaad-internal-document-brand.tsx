// Import only from verified internal document renderers. Customer documents
// use CustomerDocumentBranding and never inherit these identity details.
import type { ReactNode } from 'react';

export function InternalDocumentHeader({title,children}:{title:string;children?:ReactNode}) {
  return <header className="jaad-document-header" style={{background:'#000',color:'#fff',borderBottom:'3px solid #e30613',padding:'16px 22px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:'16px',printColorAdjust:'exact',WebkitPrintColorAdjust:'exact'}}>
    <img src="/logo.png" alt="JAAD Logistics" width={92} height={58} style={{objectFit:'contain',width:92,height:58}}/>
    <div style={{textAlign:'right'}}>
      <div style={{fontSize:17,fontWeight:700,letterSpacing:'.06em',textTransform:'uppercase'}}>{title}</div>
      <div style={{fontSize:10,marginTop:5,color:'#ddd'}}>www.jaadlogistics.com</div>
      {children}
    </div>
  </header>;
}

export function InternalLetterhead() {
  return <header className="jaad-internal-letterhead" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,background:'#000',color:'#fff',borderBottom:'3px solid #e30613',padding:'16px 22px',printColorAdjust:'exact',WebkitPrintColorAdjust:'exact'}}>
    <img src="/logo.png" alt="JAAD Logistics" width={92} height={58} style={{width:92,height:58,objectFit:'contain'}}/>
    <div style={{textAlign:'right',fontSize:11,lineHeight:1.6,overflowWrap:'anywhere'}}>
      <strong>www.jaadlogistics.com</strong><br/>support@jaadlogistics.com<br/>+234 707 568 8573
    </div>
  </header>;
}

export function InternalDocumentFooter() {
  return <footer className="jaad-document-footer" style={{marginTop:24,borderTop:'2px solid #e30613',background:'#fff',color:'#333',padding:'12px 14px',fontSize:10,textAlign:'center',lineHeight:1.6,breakInside:'avoid',printColorAdjust:'exact'}}>
    <strong>Moving Business Without Borders</strong><br/>
    Lagos, Nigeria · +234 707 568 8573 · support@jaadlogistics.com · www.jaadlogistics.com
  </footer>;
}
