"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { addCut, prepareUpload } from "@/lib/actions/cut";
import { Field } from "./form";

/** Sends the file straight to storage, and says how far it has got. */
function put(url: string, file: File, onProgress: (share: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", file.type || "video/mp4");
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error(request.responseText || "The upload was refused.")));
    request.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."));
    request.send(file);
  });
}

export function AddCut({ campaignId, creators, takesCaption }: {
  campaignId: string;
  creators: { id: string; name: string; next: number }[];
  takesCaption: boolean;
}) {
  const router = useRouter();
  const [creatorId, setCreator] = useState(creators.length === 1 ? creators[0]!.id : "");
  const [from, setFrom] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState("");
  const [caption, setCaption] = useState("");
  const [transcript, setTranscript] = useState({ text: "", fromFile: false });
  const [status, setStatus] = useState<{ busy?: string; error?: string; ok?: string }>({});
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const chosen = creators.find((c) => c.id === creatorId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen) return setStatus({ error: "Choose the creator." });
    if (from === "file" && !file) return setStatus({ error: "Choose a video file." });
    try {
      let uploadKey: string | undefined;
      if (from === "file" && file) {
        setStatus({ busy: "Sending 0%" });
        const spot = await prepareUpload(campaignId, file.size, file.type || "video/mp4");
        if (!spot.url) return setStatus({ error: spot.error ?? "The upload could not start." });
        await put(spot.url, file, (share) => setStatus({ busy: `Sending ${Math.round(share * 100)}%` }));
        uploadKey = spot.key;
      }
      setStatus({ busy: "Starting the review" });
      const answer = await addCut(campaignId, {
        creatorId, caption, transcript: transcript.text, transcriptFromFile: transcript.fromFile, uploadKey,
        link: from === "link" ? link.trim() : undefined,
        fileName: from === "file" ? file!.name : (link.trim().split("/").at(-1)?.split("?")[0] || "Linked file"),
      });
      if (answer.error) return setStatus({ error: answer.error });
      setStatus({ ok: `${chosen.name}'s version ${chosen.next} is being reviewed.` });
      setFile(null);
      setLink("");
      setCaption("");
      setTranscript({ text: "", fromFile: false });
      if (picker.current) picker.current.value = "";
      router.refresh();
    } catch (error) {
      setStatus({ error: error instanceof Error ? error.message : "Something went wrong. Try again." });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Creator" hint={chosen ? `This will be version ${chosen.next}.` : undefined}>
        {(id) => (
          <select id={id} className="input" value={creatorId} onChange={(e) => setCreator(e.target.value)}>
            <option value="" disabled>Choose</option>
            {creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </Field>
      <div>
        <div className="mb-1 flex gap-4 text-sm font-medium" role="group" aria-label="Where the video is">
          {(["file", "link"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={from === k} onClick={() => setFrom(k)} className={from === k ? "underline decoration-2 underline-offset-4" : "text-soft"}>
              {k === "file" ? "Video file" : "Link to the file"}
            </button>
          ))}
        </div>
        {from === "file" ? (
          <label
            className={`flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-3 py-4 text-center focus-within:outline-2 focus-within:outline-link ${over ? "border-link bg-clear-wash" : "border-[#a9b5b1] hover:border-soft"}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
            }}
          >
            <span className="font-medium break-all">{file ? file.name : "Drop the cut here, or choose a file"}</span>
            <span className="hint">{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : "MP4 or MOV"}</span>
            <input ref={picker} type="file" accept="video/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        ) : (
          <>
            <input aria-label="Link to the file" type="url" className="input" placeholder="https://drive.google.com/file/d/..." value={link} onChange={(e) => setLink(e.target.value)} />
            <p className="hint mt-1">Drive, Dropbox or a direct link that anyone with the link can open.</p>
          </>
        )}
      </div>
      {takesCaption && (
        <Field label="Caption" hint="Exactly as it will be posted, hashtags and line breaks included.">
          {(id) => <textarea id={id} rows={4} className="input" value={caption} onChange={(e) => setCaption(e.target.value)} />}
        </Field>
      )}
      <details>
        <summary className="text-sm font-medium">Add what is said in the video</summary>
        <div className="mt-2 space-y-2">
          <p className="hint">Without it, claims made only in speech are not checked. An SRT or VTT file is best, because it has the times.</p>
          <input
            aria-label="Subtitle file" type="file" accept=".srt,.vtt,.txt" className="block w-full text-sm"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setTranscript({ text: await f.text(), fromFile: /\.(srt|vtt)$/i.test(f.name) });
            }}
          />
          <textarea aria-label="Transcript" rows={4} className="input" placeholder="Or paste the script" value={transcript.text} onChange={(e) => setTranscript({ text: e.target.value, fromFile: false })} />
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-main" disabled={Boolean(status.busy)}>{status.busy ?? "Review this cut"}</button>
        {status.error && <p role="alert" className="text-sm text-stop">{status.error}</p>}
        {status.ok && <p role="status" className="text-sm text-clear">{status.ok}</p>}
      </div>
    </form>
  );
}
