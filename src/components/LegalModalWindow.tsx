"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";

export default function LegalModalWindow({
  title,
  intercepted = false,
  children
}: {
  title: string;
  intercepted?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);

  function closeDocument() {
    if (intercepted) {
      router.back();
      return;
    }

    try {
      const previous = new URL(document.referrer);

      if (
        previous.origin === window.location.origin &&
        previous.pathname !== window.location.pathname &&
        window.history.length > 1
      ) {
        router.back();
        return;
      }
    } catch {}

    router.replace("/");
  }

  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    if (element && !element.open) {
      element.showModal();
    }

    return () => {
      document.body.style.overflow = previousOverflow;

      if (element?.open) {
        element.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        closeDocument();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeDocument();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        margin: "auto",
        padding: 0,
        border: 0,
        width: "min(760px, calc(100vw - 24px))",
        height: "min(88dvh, 950px)",
        maxWidth: "none",
        maxHeight: "none",
        background: "#fff",
        color: "#111",
        borderRadius: 6,
        overflow: "hidden",
        boxShadow: "0 16px 50px rgba(0,0,0,.5)",
        colorScheme: "light"
      }}
    >
      <style>{`
        dialog::backdrop {
          background: rgba(0,0,0,.82);
        }

        .jaad-legal-scroll {
          scrollbar-color: #d00000 #ffffff;
          scrollbar-width: thin;
        }

        .jaad-legal-scroll > main {
          min-height: 0 !important;
          padding: 0 !important;
          background: white !important;
        }

        .jaad-legal-scroll > main > article {
          max-width: none !important;
          box-shadow: none !important;
        }
      `}</style>

      <section style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "#fff"
      }}>
        <header style={{
          position: "relative",
          flexShrink: 0,
          background: "#080808",
          borderBottom: "3px solid #d00000",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          minHeight: 62,
          padding: "8px 48px"
        }}>
          <img
            src="/jaad-logo.png"
            alt="JAAD Logistics"
            style={{
              width: 100,
              height: 44,
              objectFit: "contain"
            }}
          />

          <button
            type="button"
            autoFocus
            aria-label="Close document"
            onClick={closeDocument}
            style={{
              position: "absolute",
              right: 14,
              top: "50%",
              transform: "translateY(-50%)",
              width: 34,
              height: 34,
              borderRadius: "50%",
              border: "1px solid #666",
              background: "#222",
              color: "#fff",
              fontSize: 22,
              cursor: "pointer"
            }}
          >
            &times;
          </button>
        </header>

        <div
          className="jaad-legal-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            background: "#fff"
          }}
        >
          {children}
        </div>
      </section>
    </dialog>
  );
}