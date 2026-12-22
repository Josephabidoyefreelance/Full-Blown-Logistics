'use client';
import PhoneVerification from './phone-verification';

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
  const phoneIdentityRef = useRef<string | null>(null);
  const signalingErrorRef = useRef<{code: string; message: string} | null>(null);
  const serverCallId = useRef<string | null>(null);
  const ending = useRef(false);
  const [endingCall, setEndingCall] = useState(false);
  const pendingInit = useRef<Promise<any> | null>(null);
  async function endCrmCall() {
    if (ending.current) return;
    ending.current = true; setEndingCall(true);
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
      activeCallRef.current = null; setActiveCall(null); setConnectedAt(null); dialingRef.current = false; setCallState('Ready for outbound calls');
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

        if (next.identity !== phoneIdentityRef.current) {
          throw new Error('Phone workspace changed. Reload this page.');
        }
        createdDevice.updateToken(next.token);

        // Outbound token renewal does not require inbound registration.

        if (!mounted) return;
        setVoiceReady(true);
        setError(null);

        if (!activeCallRef.current && !dialingRef.current) {
          setCallState('Ready for outbound calls');
        }
      })().finally(() => {
        refreshing = null;
      });

      return refreshing;
    }

    function recoverPhone() {
      void refreshPhoneToken().catch((err: unknown) => {
        if (!mounted) return;
        setVoiceReady(false);
        setCallState('Phone connection error'); setError(err instanceof Error ? err.message : 'Phone session renewal failed.');
      });
    }
    async function setupDevice() {
      try {
        const response = await fetch('/customer/dashboard/workspace/support/api/twilio/token', { cache: 'no-store' });
        const payload = await readApiJson(response);

        const { Device } = await import('@twilio/voice-sdk');
        if (!mounted) return;
        if (typeof payload.token !== 'string' || !payload.token ||
            typeof payload.identity !== 'string' || !payload.identity) {
          throw new Error('Invalid phone session.');
        }
        phoneIdentityRef.current = payload.identity;
        createdDevice = new Device(payload.token, {
          logLevel: 3,
          tokenRefreshMs: 120000,
          enableImprovedSignalingErrorPrecision: true
        });
        createdDevice.audio?.outgoing(true);
        createdDevice.on('registered', () => {
          if (mounted) {
            setVoiceReady(true);
            setCallState('Ready for outbound calls');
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
            setCallState('Ready for outbound calls');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Answered');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('cancel', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready for outbound calls');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Missed');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('reject', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready for outbound calls');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Declined');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
          incoming.on('error', async () => {
            setIncomingCall(null);
            activeCallRef.current = null;
          setActiveCall(null);
            setCallState('Ready for outbound calls');
            const id = incomingRecordIdRef.current;
            if (id) await updateSupportCallStatus(id, 'Inbound Failed');
            incomingRecordIdRef.current = null;
            router.refresh();
          });
        });
        createdDevice.on('error', (err) => {
          signalingErrorRef.current = {
            code: String(err?.code ?? ''),
            message: String(err?.message ?? 'Phone signaling failed.')
          };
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
            if (intentionalHangupRef.current) return;
            setCallState('Call connection failed');
            setError(`Phone connection failed (${code || 'gateway'}).`);
            return;
          }
          setVoiceReady(false);
          setCallState('Phone connection error');
          setError(message || 'Twilio phone connection failed.');
        });
        createdDevice.on('tokenWillExpire', recoverPhone);
        if (!mounted) {
          void createdDevice.destroy();
          return;
        }

        // Outbound calling does not require inbound registration.
        setVoiceReady(true);
        setCallState('Ready for outbound calls');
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

  const [phoneVerified, setPhoneVerified] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);

  function submitCall() {
    if (!phoneVerified) {
      window.alert('Verify your registered phone before calling.');
      return;
    }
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
      setError('Phone is not connected yet. Reload this page and try again.');
      return;
    }
    if (dialingRef.current || activeCallRef.current || activeCall) return;
    signalingErrorRef.current = null;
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

        if (!phoneIdentityRef.current ||
            intent.identity !== phoneIdentityRef.current) {
          throw new Error('Phone session identity mismatch. Reload this page.');
        }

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
              setCallState('Ready for outbound calls'); if (crmNumber && !ending.current) onCrmClose?.();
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
          setCallState('Ready for outbound calls');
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
          setCallState('Ready for outbound calls');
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
          setCallState('Ready for outbound calls');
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
          setCallState('Ready for outbound calls');
          if (isExpectedCallEnd) {
            if (!wasUserHangup) {
              setCallState('Call connection failed');
              setError(`Phone connection failed (${code || 'gateway'}).`);
            }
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
        setCallState('Ready for outbound calls');
        const signaling = signalingErrorRef.current;
        const message = signaling?.message ||
          String((err as any)?.message ?? err ?? '');
        const code = signaling?.code ||
          String((err as any)?.code ?? '');
        setCallState('Call failed');
        setError(code ? `Call failed (${code}). ${message || 'Unable to connect.'}` : (message || 'Unable to start the call.'));
        setNotice(null);
        router.refresh();
      }
    });
  }

  useEffect(() => {
    if (crmNumber && device && voiceReady && phoneVerified && !autoStarted.current) {
      autoStarted.current = true;
      submitCall();
    }
  }, [crmNumber, device, voiceReady, phoneVerified]);

  const sharedDialer = (
    <div className="mx-auto flex w-full min-w-0 flex-col rounded-2xl border border-slate-700 bg-slate-900 p-3 text-center text-white shadow-lg" style={{ height: crmNumber ? "540px" : "clamp(580px, calc(100dvh - 380px), 760px)", minHeight: crmNumber ? "540px" : "580px", flexShrink: 0 }}>
      <p className="shrink-0 rounded-xl bg-slate-800 py-2.5 text-center text-base font-semibold tracking-wide text-white">Phone</p>
      <div className="mt-2 flex shrink-0 items-center rounded-lg bg-white px-2 text-black" style={{backgroundColor:'#fff'}}><input aria-label="Phone number" type="tel" value={number} disabled={!!activeCall || isPending} onChange={e=>{setNumber(e.target.value);setError(null);}} className="w-full min-w-0 bg-white py-2 text-center text-lg font-semibold outline-none" style={{backgroundColor:'#fff',color:'#171717',WebkitTextFillColor:'#171717',colorScheme:'light'}}/><button type="button" aria-label="Backspace" disabled={!!activeCall || isPending} onClick={()=>setNumber(v=>v.slice(0,-1))}>⌫</button></div>
              {incomingCall && (
                <div className="mb-2 rounded-xl border border-emerald-700/40 bg-emerald-950/20 p-2 text-center">
                  <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Incoming call</p>
                  <div className="mt-2 flex justify-center gap-2">
                    <button type="button" onClick={() => { incomingCall.reject(); setIncomingCall(null); setActiveCall(null); setCallState('Ready for outbound calls'); }} className="rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white">Decline</button>
                    <button type="button" onClick={() => { void incomingCall.accept(); setIncomingCall(null); setActiveCall(incomingCall); setCallState('Connecting…'); }} className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Answer</button>
                  </div>
                </div>
              )}
      <div role="status" className={`mt-2 flex h-5 shrink-0 items-center justify-center gap-2 text-xs font-semibold ${error ? 'text-red-400' : !phoneVerified || !voiceReady || isPending || endingCall || (activeCall && !connectedAt) ? 'text-yellow-400' : 'text-emerald-400'}`}>
  <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${error ? 'bg-red-500' : !phoneVerified || !voiceReady || isPending || endingCall || (activeCall && !connectedAt) ? 'animate-pulse bg-yellow-400' : 'bg-emerald-400'}`} />
  {error ? 'Call or connection failed' : !phoneVerified ? 'Phone verification required' : callState}
</div>
      <div className="h-12 shrink-0 overflow-y-auto text-center" aria-live="polite">{!phoneVerified && !activeCall && !isPending && <button type="button" onClick={() => setVerificationOpen(true)} className="text-xs font-medium text-amber-300 underline">Verify registered phone</button>}{connectedAt !== null && <p className="mt-1 tabular-nums text-lg">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</p>}{error && <p role="alert" className="mt-1 break-words text-xs leading-tight text-red-300">{error}</p>}{notice && <p role="status" className="mt-1 truncate text-xs text-neutral-300">{notice}</p>}</div>
      <div className="mx-auto mt-2 grid w-full max-w-[160px] shrink-0 grid-cols-2 gap-4 text-xs">
        <button type="button" disabled={!activeCall} aria-pressed={callMuted} onClick={() => { try { if (activeCall) { activeCall.mute(!activeCall.isMuted()); setCallMuted(activeCall.isMuted()); } } catch { setNotice('Mute unavailable.'); } }} className="flex flex-col items-center gap-1 disabled:opacity-40"><span className={`flex h-10 w-10 items-center justify-center rounded-full text-2xl transition active:scale-90 ${callMuted ? 'bg-white text-black' : 'bg-white/15'}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>{callMuted && <path d="M3 3l18 18"/>}</svg></span>{callMuted ? 'Unmute' : 'Mute'}</button>
        <button type="button" aria-pressed={showKeypad} onClick={() => { setShowKeypad(v => !v); }} className="flex flex-col items-center gap-1"><span className={`flex h-10 w-10 items-center justify-center rounded-full transition active:scale-90 ${showKeypad ? 'bg-white text-black' : 'bg-white/15'}`}><span className="grid grid-cols-3 gap-1">{Array.from({length:9},(_,i)=><span key={i} className="h-1.5 w-1.5 rounded-full bg-current"/>)}</span></span>Keypad</button>
      </div>

      <div className={`mt-2 flex min-h-0 flex-1 flex-col ${(showKeypad || (!activeCall && !isPending)) ? "" : "invisible"}`}>{activeCall && sentDigits && <p className="truncate text-xs">{sentDigits}</p>}<div className="grid w-full flex-1 grid-cols-3 grid-rows-4 gap-2">{keypadRows.flat().map(({digit,letters})=><button key={digit} type="button" disabled={!!activeCall && connectedAt === null} onClick={()=>{if(!activeCall){addDigit(digit);return;}try{activeCall.sendDigits(digit);setSentDigits(v=>(v+digit).slice(-32));}catch{setNotice('Unable to send keypad tone.');}}} className="flex min-h-0 flex-col items-center justify-center rounded-xl border border-slate-600/50 bg-slate-700 leading-none transition hover:bg-slate-600 active:bg-slate-500 disabled:opacity-40"><span className="block text-2xl font-semibold leading-none">{digit}</span><span className="block mt-1 text-[10px] leading-none tracking-widest">{letters || ' '}</span></button>)}</div></div>
      <div className="mt-auto flex h-[76px] shrink-0 items-center justify-center gap-4 pt-2">
        {!(activeCall || isPending || endingCall) && <button type="button" aria-label={phoneVerified ? "Start call" : "Verify registered phone"} disabled={!voiceReady && phoneVerified} onClick={() => { if (!phoneVerified) { setVerificationOpen(true); return; } submitCall(); }} className="flex flex-col items-center gap-1 text-xs disabled:opacity-50"><span className="flex h-12 w-32 items-center justify-center rounded-xl bg-green-600"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.6 3a2 2 0 0 1-.6 2l-1.3 1.3a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2-.6l3 .6a2 2 0 0 1 1.9 2.2Z"/></svg></span>{phoneVerified ? "Call" : "Verify phone"}</button>}
        <button hidden={!(activeCall || isPending || endingCall)} type="button" aria-label={activeCall || isPending ? 'End call' : 'Cancel'} disabled={endingCall} onClick={()=>{if(activeCall || isPending || dialingRef.current || activeCallRef.current){void endCrmCall();}else if(crmNumber){onCrmClose?.();}else{setNumber('');setError(null);setNotice(null);}}} className="flex flex-col items-center gap-1 text-xs [&[hidden]]:!hidden"><span className="flex h-12 w-32 items-center justify-center rounded-xl bg-red-600"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 16v-3a15 15 0 0 1 18 0v3l-5 1-2-4h-4l-2 4-5-1Z"/></svg></span>{activeCall || isPending ? 'End call' : 'Cancel'}</button>
      </div>
    </div>
  );
  useEffect(() => {
    if (!crmNumber) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('[aria-label="CRM communication"]')) return;
      if (dialingRef.current || activeCallRef.current || activeCall || isPending || ending.current || incomingCall) return;
      onCrmClose?.();
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [crmNumber, onCrmClose, activeCall, isPending, incomingCall]);
  if (crmNumber) return (
    <div className="space-y-2">
      <>
  {sharedDialer}
  <div
    hidden={!verificationOpen || phoneVerified}
    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 [&[hidden]]:!hidden"
    role="dialog"
    aria-modal="true"
    aria-label="Phone verification"
  >
    <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-xl bg-white p-4 shadow-xl dark:bg-neutral-900">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold">Phone setup</p>
        <button type="button" aria-label="Close verification" onClick={() => setVerificationOpen(false)} className="rounded-md px-3 py-2">Close</button>
      </div>
      <PhoneVerification onVerified={setPhoneVerified} />
    </div>
  </div>
</>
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

      <div className="grid w-full min-w-0 items-stretch gap-4 xl:grid-cols-[minmax(0,1fr)_370px]">
          <div className="flex min-h-0 flex-col rounded-2xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900" style={{ height: "clamp(580px, calc(100dvh - 380px), 760px)" }}>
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
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-xl text-neutral-500 dark:bg-neutral-800">☎</div>
                <p className="mt-3 text-sm font-medium text-neutral-700 dark:text-neutral-200">No calls yet</p>
                <p className="mt-1 text-xs text-neutral-400">Your call activity will appear here.</p>
              </div>
            )}
          </div>

          <>
  {sharedDialer}
  <div
    hidden={!verificationOpen || phoneVerified}
    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 [&[hidden]]:!hidden"
    role="dialog"
    aria-modal="true"
    aria-label="Phone verification"
  >
    <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-xl bg-white p-4 shadow-xl dark:bg-neutral-900">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold">Phone setup</p>
        <button type="button" aria-label="Close verification" onClick={() => setVerificationOpen(false)} className="rounded-md px-3 py-2">Close</button>
      </div>
      <PhoneVerification onVerified={setPhoneVerified} />
    </div>
  </div>
</>
        </div>
    </section>
  );
}
