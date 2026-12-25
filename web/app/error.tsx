"use client";

export default function Failed({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1>That did not work.</h1>
      <p className="mt-3 text-soft">Nothing was changed. Try again, and tell your administrator if it keeps happening.</p>
      <button className="btn mt-6" onClick={reset}>Try again</button>
    </main>
  );
}
