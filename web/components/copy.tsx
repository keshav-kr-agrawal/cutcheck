"use client";
import { useState } from "react";

export function CopyButton({ text, children = "Copy", className = "btn" }: { text: string; children?: string; className?: string }) {
  const [said, setSaid] = useState("");
  return (
    <button
      type="button" className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setSaid("Copied");
        } catch {
          setSaid("Press Ctrl+C");
        }
        setTimeout(() => setSaid(""), 1500);
      }}
    >
      <span aria-live="polite">{said || children}</span>
    </button>
  );
}
