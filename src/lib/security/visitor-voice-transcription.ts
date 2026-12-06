import 'server-only';
import { visitorService } from '@/lib/security/visitor-chat';
export async function transcribeVisitorVoice(path:string,bytes:Buffer,extension:string,mime:string) {
 const key=process.env.GROQ_API_KEY?.trim(); if(!key)return;
 try {
 const body=new FormData(); body.append('file',new Blob([new Uint8Array(bytes)],{type:mime}),`recording.${extension}`);
 body.append('model','whisper-large-v3'); body.append('language','en'); body.append('response_format','json'); body.append('temperature','0');
 const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{Authorization:`Bearer ${key}`},body,cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(!response.ok)return;
 const result=await response.json(); const text=typeof result.text==='string'?result.text.trim():'';
 if(!text||text.length>20000)return;
 const saved=await visitorService().storage.from('chat-attachments').upload('registered-support/visitor-transcripts/'+path+'.txt',Buffer.from(text,'utf8'),{contentType:'text/plain',upsert:false});
 if(saved.error)console.warn('Visitor transcript save failed.');
 }catch{console.warn('Visitor transcription unavailable.');}
}
