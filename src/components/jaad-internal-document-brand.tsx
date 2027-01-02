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
  return <header className="jaad-internal-letterhead" style={{display:'flex',alignItems:'stretch',minHeight:108,background:'#fff',borderTop:'7px solid #e30613',color:'#171717',printColorAdjust:'exact',WebkitPrintColorAdjust:'exact'}}>
    <div style={{background:'#000',width:'43%',minWidth:110,borderRadius:'0 0 54px 0',borderRight:'5px solid #e30613',borderBottom:'5px solid #e30613',padding:'18px 16px',display:'flex',alignItems:'center',justifyContent:'center'}}>
      <img src="/logo.png" alt="JAAD Logistics" width={120} height={72} style={{width:120,height:72,maxWidth:'100%',objectFit:'contain'}}/>
    </div>
    <div style={{flex:1,textAlign:'right',paddingTop:0}}>
      <div style={{background:'#000',color:'#fff',borderRadius:'24px 0 0 0',padding:'12px 15px',fontSize:11,fontWeight:600}}>www.jaadlogistics.com</div>
      <div style={{padding:'10px 15px',fontSize:11,lineHeight:1.6,overflowWrap:'anywhere'}}>support@jaadlogistics.com<br/>+234 707 568 8573</div>
    </div>
  </header>;
}

export function InternalDocumentFooter() {
  return <footer className="jaad-document-footer" style={{marginTop:24,borderTop:'2px solid #e30613',background:'#fff',color:'#333',padding:'12px 14px',fontSize:10,textAlign:'center',lineHeight:1.6,breakInside:'avoid',printColorAdjust:'exact'}}>
    <strong>Moving Business Without Borders</strong><br/>
    Lagos, Nigeria · +234 707 568 8573 · support@jaadlogistics.com · www.jaadlogistics.com
  </footer>;
}
