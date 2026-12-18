'use client';

import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';

export default function LetterSignature({
  onChange
}: {
  onChange: (signature: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);

  function point(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();

    return {
      x: (e.clientX - rect.left) * 800 / rect.width,
      y: (e.clientY - rect.top) * 240 / rect.height
    };
  }

  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary || e.button !== 0) return;

    const context = canvas.current?.getContext('2d');

    if (!context) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;

    const p = point(e);

    context.strokeStyle = '#172554';
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.lineJoin = 'round';

    context.beginPath();
    context.moveTo(p.x, p.y);
    context.lineTo(p.x + 0.1, p.y + 0.1);
    context.stroke();
  }

  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || !e.isPrimary) return;

    const context = canvas.current?.getContext('2d');

    if (!context) return;

    const p = point(e);

    context.lineTo(p.x, p.y);
    context.stroke();
  }

  function finish() {
    if (!drawing.current) return;

    drawing.current = false;

    if (canvas.current) {
      onChange(canvas.current.toDataURL('image/png'));
      setSigned(true);
    }
  }

  function clear() {
    const context = canvas.current?.getContext('2d');

    context?.clearRect(0, 0, 800, 240);

    drawing.current = false;
    setSigned(false);
    onChange('');
  }

  return (
    <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-900">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-bold">
          Handwritten signature
        </span>
        <button
          type="button"
          onClick={clear}
          className="rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold"
        >
          Clear signature
        </button>
      </div>

      <canvas
        ref={canvas}
        width={800}
        height={240}
        aria-label="Draw your handwritten signature"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        className="h-32 w-full max-w-xl touch-none rounded-lg border border-slate-300 bg-white"
      />

      <p role="status" className="mt-2 text-xs text-slate-600">
        {signed
          ? 'Signature ready for letter preview and printing.'
          : 'Sign using your mouse, touchscreen or stylus.'}
      </p>
    </div>
  );
}