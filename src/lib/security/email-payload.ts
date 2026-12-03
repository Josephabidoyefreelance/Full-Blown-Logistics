import sanitizeHtml from 'sanitize-html';
export function validateEmailPayload(fd:FormData){
 const addresses=['to_address','cc','bcc'].flatMap(k=>String(fd.get(k)??'').split(',').map(x=>x.trim()).filter(Boolean));
 if(addresses.length>50||addresses.some(x=>x.length>254||! /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x)))return 'Invalid recipient address or too many recipients.';
 const files=fd.getAll('attachments');
 if(files.length>10||files.some(f=>typeof f==='string'||!f.size||/[\x00-\x1f\x7f\/\\]/.test(f.name))||files.reduce((n,f)=>n+(typeof f==='string'?0:f.size),0)>700*1024)return 'Attachments exceed staging limits or have invalid names.';
 if(String(fd.get('subject')??'').length>250||String(fd.get('body')??'').length>100000)return 'Message is too long.';
 return null;
}
export function cleanEmailHtml(body:string){return sanitizeHtml(body,{allowedTags:['p','div','br','b','strong','i','em','u','s','ul','ol','li','blockquote','span','a','font'],allowedAttributes:{a:['href'],div:['style'],p:['style'],span:['style'],font:['face','size','color']},allowedStyles:{'*':{'text-align':[/^(left|center|right|justify)$/], 'margin-left':[/^\d{1,3}px$/]}},allowedSchemes:['https','http','mailto']});}
