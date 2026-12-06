'use client';

import { useEffect, useRef, useState } from 'react';


type Props = {
  disabled?: boolean;
  onSend: (file: File) => Promise<void>;
};

export default function VoiceNoteRecorder({
  disabled,
  onSend
}: Props) {
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chunks = useRef<Blob[]>([]);
  const alive = useRef(true);
  const busy = useRef(false);

  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    alive.current = true;

    return () => {
      alive.current = false;

      if (timer.current) clearTimeout(timer.current);

      if (recorder.current) {
        recorder.current.onstop = null;

        if (recorder.current.state !== 'inactive') {
          recorder.current.stop();
        }
      }

      stream.current?.getTracks().forEach(t => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }

    const url = URL.createObjectURL(file);
    setPreview(url);

    return () => URL.revokeObjectURL(url);
  }, [file]);

  function stop() {
    if (timer.current) clearTimeout(timer.current);

    if (recorder.current?.state === 'recording') {
      recorder.current.stop();
    }

    stream.current?.getTracks().forEach(t => t.stop());
    setRecording(false);
  }

  async function start() {
    if (busy.current || disabled) return;

    busy.current = true;
    setStarting(true);
    setError('');

    try {
      if (!navigator.mediaDevices?.getUserMedia ||
          typeof MediaRecorder === 'undefined') {
        throw new Error('Microphone recording is unavailable.');
      }

      const media = await navigator.mediaDevices.getUserMedia({
        audio: true
      });

      if (!alive.current) {
        media.getTracks().forEach(t => t.stop());
        return;
      }

      stream.current = media;
      chunks.current = [];

      const mime = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/mp4'
      ].find(t => MediaRecorder.isTypeSupported(t));

      if (!mime) {
        throw new Error('Unsupported browser audio format.');
      }

      const instance = new MediaRecorder(media, {
        mimeType: mime,
        audioBitsPerSecond: 48000
      });

      recorder.current = instance;

      instance.ondataavailable = event => {
        if (event.data.size) chunks.current.push(event.data);
      };

      instance.onstop = () => {
        if (!alive.current) return;

        const type = instance.mimeType.split(';')[0];
        const extension =
          type === 'audio/mp4' ? 'm4a' :
          type === 'audio/ogg' ? 'ogg' : 'webm';

        const audio = new File(
          chunks.current,
          `voice-${crypto.randomUUID()}.${extension}`,
          { type }
        );

        if (!audio.size || audio.size > 750 * 1024) {
          setError('Recording is empty or too large.');
          return;
        }

        setFile(audio);
      };

      instance.start(250);
      setRecording(true);

      timer.current = setTimeout(stop, 60000);

    } catch (e) {
      stream.current?.getTracks().forEach(t => t.stop());

      setError(
        e instanceof Error ? e.message : 'Microphone unavailable.'
      );
    } finally {
      busy.current = false;
      setStarting(false);
    }
  }

  async function send() {
    if (!file || busy.current || disabled) return;

    busy.current = true;
    setSending(true);
    setError('');

    try {
      await onSend(file);
      setFile(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Voice delivery unconfirmed.'
      );
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <div className="shrink-0">
      {error && (
        <div role="alert" className="absolute bottom-full left-0 right-0 z-40 mb-2 rounded-lg border bg-white p-2 text-xs text-red-600 shadow-lg">
          {error}
        </div>
      )}

      {file && preview ? (
        <div className="absolute bottom-full left-1/2 z-30 mb-3 w-[calc(100%-2rem)] max-w-[420px] -translate-x-1/2 rounded-xl border bg-white p-3 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          <div className="mb-2 text-xs font-semibold text-black dark:text-white">
            Preview voice note
          </div>

          <audio controls src={preview} className="w-full" />

          <div className="mt-2 flex justify-end gap-2">
            <button type="button" disabled={sending}
              onClick={() => { setFile(null); setError(''); }}
              className="rounded-lg p-2 text-neutral-600"
              aria-label="Discard voice note">
              <span aria-hidden="true">✕</span>
            </button>

            <button type="button" disabled={sending || disabled}
              onClick={() => void send()}
              className="rounded-lg bg-red-600 px-3 py-2 text-white"
              aria-label="Send voice note">
              {sending ? 'Sending...' : <span aria-hidden="true">➤</span>}
            </button>
          </div>
        </div>
      ) : recording ? (
        <button type="button" onClick={stop}
          className="flex items-center gap-1 rounded-lg bg-red-600 p-2 text-white"
          aria-label="Stop recording">
          <span aria-hidden="true">■</span>
          <span className="text-xs">REC</span>
        </button>
      ) : (
        <button type="button"
          disabled={disabled || starting}
          onClick={() => void start()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-black hover:bg-gray-200 disabled:opacity-40"
          title="Record voice note"
          aria-label="Record voice note">
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>
        </button>
      )}
    </div>
  );
}