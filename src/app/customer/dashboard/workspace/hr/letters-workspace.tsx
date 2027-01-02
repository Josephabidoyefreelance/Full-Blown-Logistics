"use client";
import { safeLetterHtml } from '@/lib/safe-letter-html';

import CustomerDocumentBranding from '@/app/customer/dashboard/customer-document-branding';

import {useMemo,useState} from 'react';
import LetterSignature from './letter-signature';
import {createPortal} from 'react-dom';

import {savePersistentLetter} from './persistent-letter-actions';
import SavedLetters from './saved-letters';

type Employee={id:string;name:string;department?:string|null;role_title?:string|null;email?:string|null;phone?:string|null;employee_id?:string|null};
const TYPES=['Offer Letter','Employment Letter','Posting Letter','Leave Letter','Sack/Termination Letter','Warning Letter','Other'];
function defaultBody(type:string,e:Employee){
 if(type==='Offer Letter') return `Dear ${e.name},\n\nWe are pleased to offer you the position of ${e.role_title||'the assigned position'} in the ${e.department||'the company'} department within our company.\n\nYour role will be subject to the company’s policies and applicable terms of employment.\n\nWe look forward to your contribution to the team.\n\nYours sincerely,\nHR & Careers`;
 if(type==='Leave Letter') return `Dear ${e.name},\n\nThis letter confirms your approved leave from your employer.\n\nLeave details: ______________________________\n\nPlease resume work on the stated resumption date.\n\nYours sincerely,\nHR & Careers`;
 return `Dear ${e.name},\n\nThis letter is issued by your employer regarding your employment and role as ${e.role_title||'employee'} in the ${e.department||'company'} department.\n\nPlease insert the relevant details and instructions below.\n\nYours sincerely,\nHR & Careers`;
}
export default function LettersWorkspace({employees}:{employees:Employee[]}){
 const [employeeId,setEmployeeId]=useState(employees[0]?.id||'');
 const [type,setType]=useState(TYPES[0]);
 const employee=useMemo(()=>employees.find(e=>e.id===employeeId)||employees[0],[employees,employeeId]);
 const [body,setBody]=useState(employee?defaultBody(type,employee).split('\n').map(line=>line?`<p>${line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</p>`:'<p><br/></p>').join(''):'');
 const [heading,setHeading]=useState('Offer of Employment');
 const [preview,setPreview]=useState(false);
 const [signature,setSignature]=useState('');
 const [headerColor,setHeaderColor]=useState('#ffffff');
 const [signatureVersion,setSignatureVersion]=useState(0);
 const [printEmployeeDetails,setPrintEmployeeDetails]=useState(false);
 const [saving,setSaving]=useState(false); const [message,setMessage]=useState('');
 const toHtml=(text:string)=>text.split('\n').map(line=>line?`<p>${line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</p>`:'<p><br/></p>').join('');
 const changeType=(v:string)=>{setSignature('');setSignatureVersion(n=>n+1);setType(v);if(employee)setBody(toHtml(defaultBody(v,employee)));setHeading(v==='Offer Letter'?'Offer of Employment':v==='Employment Letter'?'Official Employment':v)};
 const changeEmployee=(v:string)=>{setSignature('');setSignatureVersion(n=>n+1);setEmployeeId(v);const e=employees.find(x=>x.id===v);if(e)setBody(toHtml(defaultBody(type,e)));};
 async function save(){
  if(saving)return;
  if(!employee){
    setMessage('Select an employee before saving a letter.');
    return;
  }
  setSaving(true);
  setMessage('');
  try {
    const r=await savePersistentLetter({
      employeeId:employee.id,
      letterType:type,
      body,
      heading,
      signature,
      headerColor
    });
    setMessage(r.error || 'Letter saved successfully.');
  } catch {
    setMessage('Unable to save letter.');
  } finally {
    setSaving(false);
  }
}
 return <div className="space-y-4">
  <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
   <div className="mb-4"><h2 className="text-base font-semibold">Letters</h2><p className="text-xs text-neutral-500">Create, edit, assign and print employee letters from one dedicated workspace.</p></div>
   <div className="grid gap-3 md:grid-cols-2">
    <label className="text-xs font-semibold">Letter type<select value={type} onChange={e=>changeType(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm">{TYPES.map(x=><option key={x}>{x}</option>)}</select></label>
    <label className="text-xs font-semibold">Assign employee<select value={employee?.id||''} onChange={e=>changeEmployee(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm">{employees.map(e=><option key={e.id} value={e.id}>{e.name} — {e.employee_id||'Employee'}</option>)}</select></label>
   </div>
   {employee&&<div className="mt-3 rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600"><strong>{employee.name}</strong> · {employee.department||'Department not supplied'} · {employee.role_title||'Role not supplied'} · {employee.email||'No email'}</div>}
   {<div className="mt-4"><div className="mb-1 text-xs font-semibold">Letter heading</div><input
  value={heading}
  maxLength={500}
  onChange={e=>setHeading(e.target.value)}
  className="w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900"
/></div>}
   <div className="mt-4"><div className="mb-2 text-xs font-semibold">Document editor</div><div className="mb-2 flex flex-wrap items-center gap-1 rounded-lg border bg-neutral-50 p-2 text-xs print:hidden">{[['bold','Bold'],['italic','Italic'],['underline','Underline'],['justifyLeft','Align left'],['justifyCenter','Centre'],['justifyRight','Align right'],['justifyFull','Justify (Ctrl+J)'],['insertUnorderedList','Bullets'],['insertOrderedList','Numbering']].map(([cmd,label])=><button key={cmd} type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>{document.execCommand(cmd);const el=document.getElementById('jaad-letter-editor');if(el)setBody(safeLetterHtml(el.innerHTML))}} className="rounded border bg-white px-2 py-1 hover:bg-neutral-100">{label}</button>)}<label className="flex items-center gap-1">Size<select defaultValue="3" onChange={e=>{document.execCommand('fontSize',false,e.target.value);const el=document.getElementById('jaad-letter-editor');if(el)setBody(safeLetterHtml(el.innerHTML))}} className="rounded border bg-white px-1 py-1"><option value="2">Small</option><option value="3">Normal</option><option value="4">Large</option><option value="5">Extra large</option></select></label></div><div id="jaad-letter-editor" contentEditable suppressContentEditableWarning onInput={e=>setBody(safeLetterHtml(e.currentTarget.innerHTML))} dangerouslySetInnerHTML={{__html: safeLetterHtml(body)}} className="min-h-[420px] rounded-lg border bg-white px-8 py-7 text-sm leading-6 text-neutral-900 outline-none focus:ring-2 focus:ring-red-200 [&_p]:mb-3" /></div>
   <label className="mt-4 flex items-center gap-3 text-sm font-semibold">
  Company letter header colour
  <input
    type="color"
    value={headerColor}
    onChange={e=>setHeaderColor(e.target.value)}
    className="h-10 w-16 rounded border"
  />
</label>
<LetterSignature key={signatureVersion} onChange={setSignature}/>
{signature&&<div className="mt-2 rounded-lg border bg-white p-3">
  <p className="text-xs font-semibold text-slate-700">Current signature</p>
  <img src={signature} alt="Current signature" className="h-20 w-56 object-contain object-left"/>
  <button type="button" onClick={()=>{setSignature('');setSignatureVersion(n=>n+1)}} className="text-xs text-red-700">Remove signature</button>
</div>}
<SavedLetters
  key={employee?.id||'none'}
  employeeId={employee?.id||''}
  onSelect={letter=>{
    if(letter.employee_id!==employee?.id)return;
    setType(letter.letter_type);
    setBody(safeLetterHtml(letter.body));
    setHeading(safeLetterHtml(letter.letter_heading));
    setSignature(letter.signature_data);
    setHeaderColor(letter.header_color);
    setSignatureVersion(n=>n+1);
    setPreview(true);
  }}
/>
   {message&&<div role="status" className="mt-3 rounded-lg bg-neutral-50 p-2 text-xs text-neutral-700">{message}</div>}
   <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" onClick={save} disabled={saving} className="rounded-lg border px-4 py-2 text-xs font-semibold">{saving?'Saving…':'Save letter'}</button><button type="button" onClick={()=>{if(!employee){setMessage('Select an employee before previewing a letter.');return;}setMessage('');setPreview(true);}} className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white">Preview / Print</button></div>
  </div>
  {preview&&employee&&typeof document!=='undefined'&&createPortal(<div className="fixed inset-0 z-[200] overflow-y-auto bg-neutral-800/80 p-4" onMouseDown={e=>{if(e.target===e.currentTarget)setPreview(false)}}><div className="mx-auto w-fit max-w-full"><div className="mb-3 flex flex-wrap items-center justify-end gap-3 print:hidden"><label className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-medium"><input type="checkbox" checked={printEmployeeDetails} onChange={e=>setPrintEmployeeDetails(e.target.checked)}/> Include employee details on printout</label><button onClick={()=>window.print()} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">Print / Save PDF</button><button onClick={()=>setPreview(false)} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold">Close</button></div><div className="letter-print-sheet mx-auto min-h-[297mm] w-[210mm] max-w-full bg-white px-[15mm] py-[15mm] text-neutral-900 shadow-2xl"><div className="rounded-t-lg border-b border-neutral-200 px-6 py-5" style={{backgroundColor:headerColor,color:parseInt(headerColor.slice(1),16)>0x909090?"#171717":"#ffffff",printColorAdjust:"exact",WebkitPrintColorAdjust:"exact"}}><CustomerDocumentBranding /></div><div className="mt-8 text-sm text-neutral-500"><CustomerDocumentBranding details /></div><div className="mt-4 text-sm text-neutral-500">{new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'long',year:'numeric'})}</div> {printEmployeeDetails&&<div className="mt-8 rounded-lg border border-neutral-300 p-4 text-sm"><div className="mb-2 font-bold uppercase tracking-wide text-xs">Employee details</div><div><strong>Name:</strong> {employee.name}</div><div><strong>Employee ID:</strong> {employee.employee_id||'Not supplied'}</div><div><strong>Role:</strong> {employee.role_title||'Not supplied'}</div><div><strong>Department:</strong> {employee.department||'Not supplied'}</div><div><strong>Email:</strong> {employee.email||'Not supplied'}</div><div><strong>Phone:</strong> {employee.phone||'Not supplied'}</div></div>}{<div className="mt-7 text-center text-lg font-bold" dangerouslySetInnerHTML={{__html: safeLetterHtml(heading)}}/>}<div className="letter-body mt-5 whitespace-normal break-words text-justify text-[13px] leading-[1.75] [&_p]:mb-3" dangerouslySetInnerHTML={{__html: safeLetterHtml(body)}} /><div className="mt-8">{signature&&<img src={signature} alt="Handwritten signature" className="mb-2 h-20 w-56 object-contain object-left"/>}<strong>HR &amp; Careers</strong></div></div></div><style>{`@media print{body *{visibility:hidden!important}.letter-print-sheet,.letter-print-sheet *{visibility:visible!important}.letter-print-sheet{position:absolute!important;left:0!important;top:0!important;width:180mm!important;height:auto!important;min-height:0!important;max-width:none!important;overflow:visible!important;box-shadow:none!important;padding:0!important}.letter-body{text-align:justify!important;font-size:11pt!important;line-height:1.45!important}.letter-body p{margin:0 0 9pt!important}.print\\:hidden{display:none!important}@page{size:A4;margin:15mm}}`}</style></div>,document.body)}
 </div>;
}
