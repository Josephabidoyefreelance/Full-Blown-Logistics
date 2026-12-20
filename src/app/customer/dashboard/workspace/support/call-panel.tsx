'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { logSupportCall, updateSupportCallStatus } from './actions';
import type { Device as TwilioDeviceType, Call as TwilioCallType } from '@twilio/voice-sdk';

type Call = { id: string; number: string; status: string; created_at: string };

async function readApiJson(response: Response) {
  const body = await response.text();
  let payload: any;
  try {
    payload = body ? JSON.parse(body) : {};
  } catch {
    const hint = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    throw new Error(
      response.status === 404
        ? 'Twilio token API route was not found (404). Make sure app/api/twilio/token/route.ts is installed, then restart the Next.js server.'
        : `Twilio token API returned HTML instead of JSON (HTTP ${response.status}). ${hint || 'Check the Next.js terminal for the server error.'}`
    );
  }
  if (!response.ok) throw new Error(payload?.error || `Request failed (HTTP ${response.status}).`);
  return payload;
}

const keypadRows = [
  [{ digit: '1', letters: '' }, { digit: '2', letters: 'ABC' }, { digit: '3', letters: 'DEF' }],
  [{ digit: '4', letters: 'GHI' }, { digit: '5', letters: 'JKL' }, { digit: '6', letters: 'MNO' }],
  [{ digit: '7', letters: 'PQRS' }, { digit: '8', letters: 'TUV' }, { digit: '9', letters: 'WXYZ' }],
  [{ digit: '*', letters: '' }, { digit: '0', letters: '+' }, { digit: '#', letters: '' }],
];

export default function CallPanel({ history, crmNumber, onCrmClose }: { history: Call[]; crmNumber?: string; onCrmClose?: () => void }) {
  const autoStarted = useRef(false);
  const serverCallId = useRef<string | null>(null);
  const ending = useRef(false);
  const [endingCall, setEndingCall] = useState(false);
  const pendingInit = useRef<Promise<any> | null>(null);
  async function endCrmCall() {
    if (ending.current) return;
    ending.current = true; setEndingCall(true); setShowAudio(false);
    intentionalHangupRef.current = true; ++callAttemptRef.current;
    setCallState('Ending call...'); setError(null); activeCallRef.current?.disconnect(); device?.disconnectAll();
    try {
      const initialized = await pendingInit.current;
      const id = serverCallId.current || initialized?.callId;
      if (id) {
        const response = await fetch('/api/twilio/end-call', {
          method: 'POST', credentials: 'same-origin',
          headers: {'Content-Type':'application/json'},
          body: JSON.stringify({callId:id, context: 'customer'})
        });
        await readApiJson(response);
      }
      activeCallRef.current?.disconnect(); device?.disconnectAll();
      onCrmClose?.();
    } catch (err) {
      activeCallRef.current?.disconnect(); device?.disconnectAll();
      setError('Remote termination could not be confirmed. Press End call to retry.');
    } finally { ending.current = false; setEndingCall(false); }
  }
  const [number, setNumber] = useState(crmNumber ?? '');
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const intentionalHangupRef = useRef(false);
  const dialingRef = useRef(false);
  const activeCallRef = useRef<TwilioCallType | null>(null);
  const callAttemptRef = useRef(0);
  const router = useRouter();
  const [device, setDevice] = useState<TwilioDeviceType | null>(null);
  const [activeCall, setActiveCall] = useState<TwilioCallType | null>(null);
  const [incomingCall, setIncomingCall] = useState<TwilioCallType | null>(null);
  const incomingRecordIdRef = useRef<string | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const [callState, setCallState] = useState('Connecting phone…');
  const [callMuted, setCallMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [showAudio, setShowAudio] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudio, setSelectedAudio] = useState('default');
  const [audioBusy, setAudioBusy] = useState(false);
  const [sentDigits, setSentDigits] = useState('');
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (connectedAt === null) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - connectedAt) / 1000)));
    tick(); const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [connectedAt]);


  useEffect(() => {
    let mounted = true;
    let createdDevice: TwilioDeviceType | null = null;

    let refreshing: Promise<void> | null = null;

    function refreshPhoneToken(): Promise<void> {
      if (refreshing) return refreshing;

      refreshing = (async () => {
        const next = await readApiJson(
          await fetch('/customer/dashboard/workspace/support/api/twilio/token', {
            cache: 'no-store',
            credentials: 'same-origin'
          })
        );

        if (!mounted || !createdDevice) return;

        if (typeof next.token !== 'string' || !next.token) {
          throw new Error('Phone token unavailable.');
        }

        createdDevice.updateToken(next.token);

        if (!crmNumber &&
            createdDevice.state === 'unregistered') {
          await createdDevice.register();
        }

        if (!mounted) return;
        setVoiceReady(true);
        setError(null);

        if (!activeCallRef.current && !dialingRef.current) {
          setCallState('Ready to call');
        }
      })().finally(() => {
        refreshing = null;
      });

      return refreshing;
    }

    function recoverPhone() {
      void refreshPhoneToken().catch(() => {
        if (!mounted) return;
        setVoiceReady(false);
        setError('Phone session renewal failed. Sign in again if your session has expired.');
      });
    }
    async function setupDevice() {
      try {
        const response = await fetch('/customer/dashboard/workspace/support/api/twilio/token', { cache: 'no-store' });
        const payload = await readApiJson(response);

        const { Device } = await import('@twilio/voice-sdk');
        if (!mounted) return;
        createdDevice = new Device(payload.token, { logLevel: 5, tokenRefreshMs: 120000 });
        createdDevice.audio?.outgoing(true);
        createdDevice.on('registered', () => {
          if (mounted) {
            setVoiceReady(true);
            setCallState('Ready to call');
          }
        });
        createdDevice.on('incoming', async (incoming) => {
          if (crmNumber) { incoming.reject(); return; }
          if (!mounted) {
            incoming.reject();
            return;
          }
          setIncomingCall(incoming);
          setActiveCall(incoming);
          setCallState('Incoming call');
          setError(null);
          setNotice(null);

          const from = String(incoming.parameters?.From ?? incoming.customParameters?.get?.('From') ?? '').trim();
          const formData = new FormData();
          formData.set('number', from || 'Unknown caller');
          const logged = await logSupportCall(formData, 'Inbound Ringing');
          if (logged?.error) {
            setNotice(`Incoming call, but history could not be saved: ${logged.error}`);
          } else if (logged?.id) {
            incomingRecordIdRef.current = logged.id;
            router.refresh();
          }

          incoming.on('accept', async () => {
            setIncomingCall(null);
            setCallState('Connected to caller');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Answered');
            router.refresh();
          });
          incoming.on('disconnect', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready to call');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Answered');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('cancel', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready to call');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Missed');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('reject', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready to call');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Declined');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('error', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready to call');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Failed');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
        });
        createdDevice.on('error', (err) => {
          if (!mounted) return;
          const message = String(err?.message ?? '');
          const code = String((err as any)?.code ?? (err as any)?.causes?.[0]?.code ?? '');
          if (code === '20104' ||
              code === '31205' ||
              /AccessTokenExpired|token.*expired/i.test(message)) {
            setVoiceReady(false);
            recoverPhone();
            return;
          }
          const normalCallLifecycle =
            code === '31005' ||
            code === '31000' ||
            /31000|31005/.test(String(err)) ||
            /gateway.*HANGUP|HANGUP.*gateway/i.test(message) ||
            /UnknownError.*General Error|General Error/i.test(message);
          if (normalCallLifecycle) {
            setError(null);
            if (!activeCall) setCallState('Ready to call');
            return;
          }
          setVoiceReady(false);
          setCallState('Phone connection error');
          setError(message || 'Twilio phone connection failed.');
        });
        createdDevice.on('tokenWillExpire', recoverPhone);
        if (crmNumber) { setVoiceReady(true); setCallState("Ready to call"); }
        else await createdDevice.register();
        if (mounted) setDevice(createdDevice);
      } catch (err) {
        if (mounted) {
          setVoiceReady(false);
          setCallState('Phone not connected');
          setError(err instanceof Error ? err.message : 'Could not connect the phone.');
        }
      }
    }

    void setupDevice();

    const renewalTimer = window.setInterval(() => {
      if (createdDevice) recoverPhone();
    }, 240000);

    const onResume = () => {
      if (document.visibilityState === 'visible' &&
          createdDevice) recoverPhone();
    };

    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.clearInterval(renewalTimer);
      document.removeEventListener('visibilitychange', onResume);
      mounted = false;
      callAttemptRef.current++;
      intentionalHangupRef.current = true;
      if (createdDevice) void createdDevice.destroy();
    };
  }, []);

  const recentCalls = history;

  // Metrics are derived from the statuses saved in call history.
  // Twilio's status callback must update these records for the outcome counts to be authoritative.
  const normalizedStatus = (status: string) => status.toLowerCase().trim();
  const answeredCalls = history.filter((call) => {
    const status = normalizedStatus(call.status);
    return status === 'answered' || status === 'completed' || status.includes('answered') || status.includes('completed');
  }).length;
  const declinedCalls = history.filter((call) => {
    const status = normalizedStatus(call.status);
    return status.includes('declined') || status.includes('busy') || status.includes('rejected');
  }).length;
  const unansweredCalls = history.filter((call) => {
    const status = normalizedStatus(call.status);
    return status.includes('no-answer') || status.includes('no answer') || status.includes('unanswered') || status.includes('timeout');
  }).length;
  const inboundCalls = history.filter((call) => normalizedStatus(call.status).includes('inbound')).length;
  const failedCalls = history.filter((call) => {
    const status = normalizedStatus(call.status);
    return status.includes('failed') || status.includes('error');
  }).length;

  function addDigit(digit: string) {
    setNumber((current) => `${current}${digit}`.slice(0, 30));
    setError(null);
    setNotice(null);
  }

  function submitCall() {
    const destination = number.trim().replace(/[\s().-]/g, '');
    if (!destination) {
      setError('Enter a phone number before placing a call.');
      return;
    }
    if (!/^\+[1-9]\d{7,14}$/.test(destination)) {
      setError('Enter a valid phone number in international format, for example +2348012345678.');
      return;
    }
    if (!device || !voiceReady) {
      setError('The JAAD phone is not connected yet. Check Twilio configuration and reload this page.');
      return;
    }
    if (dialingRef.current || activeCallRef.current || activeCall) return;
    const attempt = ++callAttemptRef.current;
    dialingRef.current = true;

    setError(null);
    setNotice(null);
    startTransition(async () => {
      try {
        intentionalHangupRef.current = false;
        setCallState(`Calling ${destination}…`);
        const initRequest = fetch('/api/twilio/initialize', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: 'customer',
            number: destination
          })
        });

                pendingInit.current = initRequest.then(readApiJson);
        const intent = await pendingInit.current;
        serverCallId.current = intent.callId;

        if (!intent.callId || !intent.intentId) {
          throw new Error('Secure call initialization failed.');
        }

        if (attempt !== callAttemptRef.current || intentionalHangupRef.current) {
          dialingRef.current = false;
          router.refresh();
          return;
        }

        const freshToken = await readApiJson(
          await fetch('/customer/dashboard/workspace/support/api/twilio/token', { cache: 'no-store' })
        );

        device.updateToken(freshToken.token);

        if (attempt !== callAttemptRef.current || intentionalHangupRef.current) {
          dialingRef.current = false;
          router.refresh();
          return;
        }

        const call = await device.connect({
          params: {
            To: destination,
            CallIntent: intent.intentId
          }
        });
        if (attempt !== callAttemptRef.current || intentionalHangupRef.current) {
          call.disconnect();
          dialingRef.current = false;
          return;
        }
        activeCallRef.current = call;
        setActiveCall(call);
        setCallMuted(false);
        setSpeakerOn(false);
        dialingRef.current = false;

        // Save the local Voice SDK lifecycle to the same history row. This works
        // on localhost too; it does not rely on Twilio reaching a localhost webhook.
        const supportCallId: string = intent.callId;
        let pendingStatus: string | null = null;
        let wasAccepted = false;
        let statusWriteInProgress = false;
        let terminalStatus: string | null = null;

        const persistStatus = async (status: string) => {
          if (!supportCallId) {
            pendingStatus = status;
            return;
          }
          if (statusWriteInProgress) {
            pendingStatus = status;
            return;
          }
          statusWriteInProgress = true;
          try {
            const update = await updateSupportCallStatus(supportCallId, status);
            if (update?.error) setNotice(`Call status could not be saved: ${update.error}`);
            else router.refresh();
          } finally {
            statusWriteInProgress = false;
            if (pendingStatus && supportCallId) {
              const nextStatus = pendingStatus;
              pendingStatus = null;
              void persistStatus(nextStatus);
            }
          }
        };

        const lifecycleTimer = window.setInterval(() => {
          if (call.status() === 'closed' || activeCallRef.current !== call) {
            window.clearInterval(lifecycleTimer);
            if (activeCallRef.current === call) {
              activeCallRef.current = null; setActiveCall(null); setConnectedAt(null);
              setCallState('Ready to call'); if (crmNumber && !ending.current) onCrmClose?.();
            }
          }
        }, 500);
        for (const event of ['disconnect', 'cancel', 'reject', 'error'] as const) {
          call.on(event, () => window.clearInterval(lifecycleTimer));
        }
        call.on('ringing', () => {
          setCallState(`Ringing ${destination}…`);
        });
        call.on('accept', () => {
          wasAccepted = true;
          setConnectedAt(Date.now());
          setCallState(`Connected to ${destination}`);
        });
        call.on('reject', () => {
          if (crmNumber && !ending.current) onCrmClose?.();
          dialingRef.current = false;
          terminalStatus = 'Declined / Busy';
          activeCallRef.current = null;
          activeCallRef.current = null;
          setActiveCall(null);
          setCallMuted(false);
          setSpeakerOn(false);
          setCallState('Ready to call');
          setNotice(null);
          router.refresh();
        });
        call.on('cancel', () => {
          if (crmNumber && !ending.current) onCrmClose?.();
          dialingRef.current = false;
          const wasUserHangup = intentionalHangupRef.current;
          intentionalHangupRef.current = false;
          activeCallRef.current = null;
          activeCallRef.current = null;
          setActiveCall(null);
          setCallMuted(false);
          setSpeakerOn(false);
          setCallState('Ready to call');
          if (!wasAccepted) {
            terminalStatus = wasUserHangup ? 'Declined / Busy' : (terminalStatus || 'Unanswered');
          }
          router.refresh();
        });
        call.on('disconnect', () => {
          if (crmNumber && !ending.current) onCrmClose?.();
          dialingRef.current = false;
          const wasUserHangup = intentionalHangupRef.current;
          intentionalHangupRef.current = false;
          activeCallRef.current = null;
          activeCallRef.current = null;
          setActiveCall(null);
          setCallMuted(false);
          setSpeakerOn(false);
          setCallState('Ready to call');
          setNotice(null);
          const finalStatus = wasAccepted ? 'Answered' : (terminalStatus || (wasUserHangup ? 'Declined / Busy' : 'Unanswered'));
          router.refresh();
        });
        call.on('error', (err) => {
          setConnectedAt(null);
          if (crmNumber) { call.disconnect(); if (!ending.current) onCrmClose?.(); }
          dialingRef.current = false;
          const message = String(err?.message ?? '');
          const code = String((err as any)?.code ?? '');
          const isExpectedCallEnd =
            code === '31005' ||
            code === '31000' ||
            /31000|31005/.test(String(err)) ||
            /gateway.*HANGUP|HANGUP.*gateway/i.test(message) ||
            /UnknownError.*General Error|General Error/i.test(message);
          const wasUserHangup = intentionalHangupRef.current;
          activeCallRef.current = null;
          activeCallRef.current = null;
          setActiveCall(null);
          setCallMuted(false);
          setSpeakerOn(false);
          setCallState('Ready to call');
          if (isExpectedCallEnd) {
            setError(null);
            setNotice(null);
            terminalStatus = wasAccepted ? 'Answered' : (wasUserHangup ? 'Declined / Busy' : 'Failed');
          } else {
            setError(message || 'The call could not be connected.');
            terminalStatus = 'Failed';
          }
          intentionalHangupRef.current = false;
          router.refresh();
        });

        router.refresh();
      } catch (err) {
        dialingRef.current = false;
        if (attempt !== callAttemptRef.current || intentionalHangupRef.current) return;
        setActiveCall(null);
        setCallState('Ready to call');
        const message = String((err as any)?.message ?? err ?? '');
        const code = String((err as any)?.code ?? '');
        if (code === '31000' || code === '31005' || /UnknownError.*General Error|Received an error from the gateway/i.test(message)) {
          setError(null);
          setNotice(null);
        } else {
          setError(message || 'Unable to start the call.');
        }
      }
    });
  }

  useEffect(() => {
    if (crmNumber && device && voiceReady && !autoStarted.current) {
      autoStarted.current = true;
      submitCall();
    }
  }, [crmNumber, device, voiceReady]);

  if (crmNumber) return (
    <div className="rounded-b-xl bg-gradient-to-b from-neutral-800 to-neutral-950 px-4 py-4 text-white text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-2xl">&#9787;</div>
      <p className="mt-4 break-all text-2xl font-semibold">{number}</p>
      <p role="status" className="mt-2 text-sm text-neutral-300">{callState}</p>
      {connectedAt !== null && <p className="mt-1 tabular-nums text-lg">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-neutral-300">{notice}</p>}
      <div className="mx-auto mt-4 grid max-w-[240px] grid-cols-3 gap-2">
        <button type="button" disabled={!activeCall} aria-pressed={callMuted} onClick={() => { try { if (activeCall) { activeCall.mute(!activeCall.isMuted()); setCallMuted(activeCall.isMuted()); } } catch { setNotice('Mute unavailable.'); } }} className="flex flex-col items-center gap-2 disabled:opacity-40"><span className={`flex h-12 w-12 items-center justify-center rounded-full text-2xl transition active:scale-90 ${callMuted ? 'bg-white text-black' : 'bg-white/15'}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>{callMuted && <path d="M3 3l18 18"/>}</svg></span>{callMuted ? 'Unmute' : 'Mute'}</button>
        <button type="button" aria-pressed={showKeypad} onClick={() => { setShowKeypad(v => !v); setShowAudio(false); }} className="flex flex-col items-center gap-2"><span className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-90 ${showKeypad ? 'bg-white text-black' : 'bg-white/15'}`}><span className="grid grid-cols-3 gap-1">{Array.from({length:9},(_,i)=><span key={i} className="h-1.5 w-1.5 rounded-full bg-current"/>)}</span></span>Keypad</button>
        <button type="button" aria-pressed={showAudio} onClick={async () => { setShowAudio(v => !v); setShowKeypad(false); try { const list = await navigator.mediaDevices.enumerateDevices(); setAudioOutputs(list.filter(d => d.kind === 'audiooutput')); } catch { setNotice('Use your system sound settings.'); } }} className="flex flex-col items-center gap-2"><span className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-90 ${showAudio ? 'bg-white text-black' : 'bg-white/15'}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12"/></svg></span>Audio</button>
      </div>
      {showAudio && <div className="mt-4 rounded-2xl bg-white/10 p-3 text-left"><p className="mb-2 text-xs text-neutral-300">Choose call audio output</p>{[{deviceId:'default',label:'System default'},...audioOutputs.filter(d=>d.deviceId && d.deviceId !== 'default')].map((d,i)=><button key={d.deviceId} type="button" disabled={audioBusy} onClick={async()=>{setAudioBusy(true);try{const audio=device?.audio;if(!audio?.isOutputSelectionSupported) throw new Error('Unsupported');await audio.speakerDevices.set(d.deviceId); await audio.ringtoneDevices.set(d.deviceId);setSelectedAudio(d.deviceId);setShowAudio(false);setNotice('Audio: '+(d.label || `Output ${i}`));}catch{setNotice('Audio switching unavailable. Choose output in system sound settings.');}finally{setAudioBusy(false);setShowAudio(false);}}} className="flex w-full items-center justify-between rounded-lg p-3 text-sm hover:bg-white/10 disabled:opacity-50"><span>{d.label || `Output ${i}`}</span>{selectedAudio===d.deviceId && <span>Selected</span>}</button>)}<p className="mt-2 text-xs text-neutral-400">Available outputs depend on your browser and hardware.</p></div>}
      {showKeypad && <div className="mt-4"><p className="mb-2 text-sm text-neutral-300">{connectedAt === null ? 'Available when connected' : 'Send keypad tones'}</p><p className="min-h-6 break-all">{sentDigits}</p><div className="mx-auto grid max-w-xs grid-cols-3 gap-2">{keypadRows.flat().map(({digit,letters})=><button key={digit} type="button" disabled={!activeCall || connectedAt === null} onClick={()=>{try{activeCall?.sendDigits(digit);setSentDigits(v=>(v+digit).slice(-32));}catch{setNotice('Unable to send keypad tone.');}}} className="rounded-full bg-white/15 py-2 transition active:bg-white/40 disabled:opacity-40"><span className="block text-2xl">{digit}</span><span className="block text-[10px] tracking-widest">{letters || ' '}</span></button>)}</div></div>}
      <button type="button" aria-label="End call" className="mx-auto mt-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-600 transition hover:bg-red-500 active:scale-90" disabled={endingCall} onClick={()=>void endCrmCall()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><path d="M3 16v-3a15 15 0 0 1 18 0v3l-5 1-2-4h-4l-2 4-5-1Z"/></svg></button><p className="mt-2 text-sm">End call</p>
    </div>
  );
  return (
    <section className="space-y-4">
       <div className="flex flex-wrap items-center justify-between gap-3">
         <div>
           <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Call centre</h2>
           <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Call history and dial pad in one view.</p>
         </div>
         <span className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">{history.length} recorded calls</span>
       </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{notice}</p>}

      {/* Call metrics dashboard; the existing keypad and call-history layout remain unchanged. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-6">
        {[
          { label: 'Inbound Calls', value: inboundCalls, detail: 'Incoming calls received' },
          { label: 'Outbound Calls', value: history.length - inboundCalls, detail: 'Total recorded attempts' },
          { label: 'Answered', value: answeredCalls, detail: 'Answered or completed' },
          { label: 'Declined / Busy', value: declinedCalls, detail: 'Declined, rejected or busy' },
          { label: 'Unanswered', value: unansweredCalls, detail: 'No answer or timeout' },
          { label: 'Total Calls', value: history.length, detail: 'All calls recorded' },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
          >
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{metric.label}</p>
            <p
              className="mt-2 text-2xl font-bold tracking-tight"
              style={{ color: ({
                'Outbound Calls': '#2563eb',
                Answered: '#16a34a',
                'Declined / Busy': '#dc2626',
                Unanswered: '#7c3aed',
                'Inbound Calls': '#d97706',
                'Total Calls': '#2563eb',
              } as Record<string, string>)[metric.label] }}
            >
              {metric.value}
            </p>
            <p className="mt-1 text-[10px] text-neutral-400">{metric.detail}</p>
          </div>
        ))}
      </div>

      <div className="w-full min-w-0" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(320px, 370px)", alignItems: "stretch", gap: "18px" }}>
          <div className="flex min-h-0 flex-col rounded-2xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900" style={{ height: "clamp(330px, calc(100dvh - 470px), 520px)", minHeight: "330px" }}>
            <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3 dark:border-neutral-800">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Recent calls</h3>
                <p className="mt-0.5 text-[11px] text-neutral-500">Latest call activity</p>
              </div>
              <button type="button" onClick={() => router.refresh()} className="text-xs font-semibold text-red-600 hover:text-red-700">Refresh</button>
            </div>
            {recentCalls.length ? (
              <div className="min-h-0 flex-1 divide-y divide-neutral-100 overscroll-contain dark:divide-neutral-800" style={{ minHeight: 0, overflowY: "scroll", overflowX: "hidden", flex: "1 1 0%", scrollbarGutter: "stable", overscrollBehavior: "contain" }}>
                {recentCalls.map((call) => (
                  <div key={call.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">☎</div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-neutral-800 dark:text-neutral-100">{call.number}</p>
                      <p className="mt-0.5 text-[11px] text-neutral-500">{new Date(call.created_at).toISOString().slice(0, 16).replace('T', ' ')}</p>
                    </div>
                    <span className="rounded-full bg-neutral-100 px-2 py-1 text-[10px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">{call.status}</span>
                    <button type="button" onClick={() => { setNumber(call.number); }} title="Dial this number again" aria-label={`Dial ${call.number} again`} className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs font-semibold text-neutral-600 hover:border-red-300 hover:text-red-600 dark:border-neutral-700 dark:text-neutral-300">Redial</button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-12 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-xl text-neutral-500 dark:bg-neutral-800">☎</div>
                <p className="mt-3 text-sm font-medium text-neutral-700 dark:text-neutral-200">No calls yet</p>
                <p className="mt-1 text-xs text-neutral-400">Your call activity will appear here.</p>
              </div>
            )}
          </div>

          <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900" style={{ height: "clamp(330px, calc(100dvh - 470px), 520px)", minHeight: "330px" }}>
            <div className="bg-neutral-950 px-4 py-2.5 text-white">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold">JAAD Phone</p>
                  <p className="mt-1 text-[11px] text-neutral-400">Softphone dialler</p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-neutral-200"><span className={`h-1.5 w-1.5 rounded-full ${voiceReady ? 'bg-emerald-400' : 'bg-amber-400'}`} /> {callState}</span>
              </div>
            </div>

            <form ref={formRef} onSubmit={(event) => event.preventDefault()} className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden p-3">
              {incomingCall && (
                <div className="mb-2 rounded-xl border border-emerald-700/40 bg-emerald-950/20 p-2 text-center">
                  <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Incoming call</p>
                  <div className="mt-2 flex justify-center gap-2">
                    <button type="button" onClick={() => { incomingCall.reject(); setIncomingCall(null); setActiveCall(null); setCallState('Ready to call'); }} className="rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white">Decline</button>
                    <button type="button" onClick={() => { void incomingCall.accept(); setIncomingCall(null); setActiveCall(incomingCall); setCallState('Connecting…'); }} className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Answer</button>
                  </div>
                </div>
              )}
              <label htmlFor="support-call-number" className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Phone number</label>
              <div className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 dark:border-neutral-700 dark:bg-neutral-800">
                <span className="text-neutral-400">☎</span>
                <input
                  id="support-call-number"
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#171717',
                    WebkitTextFillColor: '#171717',
                    colorScheme: 'light'
                  }}
                  name="number"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  value={number}
                  onChange={(event) => { setNumber(event.target.value); setError(null); setNotice(null); }}
                  placeholder="Enter number"
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-center text-lg font-semibold tracking-wider text-neutral-900 outline-none placeholder:text-sm placeholder:font-normal placeholder:tracking-normal dark:text-neutral-100"
                />
                <button type="button" aria-label="Delete last digit" title="Delete last digit" onClick={() => setNumber((current) => current.slice(0, -1))} className="rounded-md px-2 py-1 text-lg text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-700">⌫</button>
              </div>

              <div className="mx-auto mt-2 grid min-h-0 w-full flex-1 grid-cols-3 grid-rows-4 gap-1.5 overflow-hidden">
                {keypadRows.flat().map(({ digit, letters }) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => addDigit(digit)}
                    className="flex h-full min-h-0 flex-col items-center justify-center rounded-lg border border-neutral-200 bg-white transition hover:border-emerald-300 hover:bg-emerald-50 active:scale-[0.98] dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-emerald-950/30"
                  >
                    <span className="text-base font-semibold text-neutral-800 dark:text-neutral-100">{digit}</span>
                    {letters && <span className="mt-0.5 text-[9px] font-semibold tracking-[0.2em] text-neutral-400">{letters}</span>}
                  </button>
                ))}
              </div>

              {activeCall && <div className="mt-1 flex shrink-0 items-center justify-center gap-2" aria-label="In-call audio controls">
                <button type="button" aria-pressed={callMuted} onClick={() => { try { activeCall.mute(!callMuted); setCallMuted(!callMuted); } catch { setError('Mute control is not available for this call.'); } }} className="rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold dark:border-neutral-700">{callMuted ? 'Unmute' : 'Mute'}</button>

              </div>}
              <div className="mt-1 flex shrink-0 items-center justify-center gap-2 pb-1">
                {activeCall && (                <button type="button" aria-pressed={speakerOn} onClick={async () => {
                  try {
                    const audio = device?.audio;
                    if (!audio?.speakerDevices?.set) { setNotice('Speaker selection is not supported by this browser. Use your system audio output settings.'); return; }
                    const devices = await navigator.mediaDevices.enumerateDevices();
                    const outputs = devices.filter((item) => item.kind === 'audiooutput');
                    const alternate = outputs.find((item) => item.deviceId !== 'default' && item.deviceId !== 'communications');
                    if (!alternate) { setNotice('No alternative speaker detected. Select your speaker in the operating system.'); return; }
                    await audio.speakerDevices.set(speakerOn ? 'default' : alternate.deviceId);
                    setSpeakerOn(!speakerOn);
                    setNotice(speakerOn ? 'Default audio output selected.' : `Audio output: ${alternate.label || 'external speaker'}`);
                  } catch { setNotice('Speaker switching is unavailable. Check browser audio permissions or system sound settings.'); }
                }} className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-neutral-300 bg-white text-neutral-700 transition hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white dark:hover:bg-neutral-800" aria-label={speakerOn ? "Use default audio output" : "Switch to speaker"} title={speakerOn ? "Default audio" : "Speaker"}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 9a5 5 0 0 1 0 6"/><path d="M18 6a9 9 0 0 1 0 12"/></svg></button>
                )}
                <button type="button" onClick={() => { setNumber(''); setError(null); setNotice(null); }} className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800">Clear</button>
                {(activeCall || isPending) ? (
                  <button
                    type="button"
                    aria-label="End call"
                    title="End call"
                    onClick={() => {
                      if (!activeCall && !isPending) return;
                      intentionalHangupRef.current = true;
                      ++callAttemptRef.current;
                      dialingRef.current = false;
                      setCallState('Ending call…');
                      if (activeCall) activeCall.disconnect();
                      else device?.disconnectAll();
                      activeCallRef.current = null;
                      setActiveCall(null);
                      setCallState('Ready to call');
                    }}
                    className="inline-flex h-14 w-14 items-center justify-center rounded-full text-2xl font-semibold text-white shadow-md transition hover:brightness-95 active:scale-95"
                    style={{ backgroundColor: '#dc2626', border: '1px solid #b91c1c' }}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-7 w-7"><path d="M12 8c-3.75 0-7.2 1.25-9.95 3.35A2.7 2.7 0 0 0 1 13.5V16a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2v-1.65a14.4 14.4 0 0 1 8 0V16a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2v-2.5c0-.86-.39-1.65-1.05-2.15C19.2 9.25 15.75 8 12 8Z"/></svg>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={submitCall}
                    aria-label="Start call"
                    title={isPending ? 'Calling…' : 'Call'}
                    disabled={isPending || !voiceReady || dialingRef.current}
                    className="inline-flex h-14 w-14 items-center justify-center rounded-full text-2xl font-semibold text-white shadow-md transition hover:brightness-95 active:scale-95 disabled:cursor-wait disabled:opacity-80"
                    style={{ backgroundColor: '#16a34a', border: '1px solid #15803d' }}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-7 w-7"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.56 3.57.56a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2Z"/></svg>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
    </section>
  );
}
