import type { Metadata } from "next";

export const metadata: Metadata = { title: "Acme Glow Serum, 30 ml", description: "A sample product page for the Cutcheck demo." };

/** The made-up brand's product page, so the live price check has a real page to read. */
export default function Serum() {
  return (
    <main className="mx-auto max-w-lg px-5 py-16">
      <p className="hint">Sample page for the Cutcheck demo. Acme Glow is made up and nothing is for sale.</p>
      <h1 className="mt-6">Acme Glow Serum, 30 ml</h1>
      <p className="mt-4 text-2xl font-bold">₹1,199 <s className="text-lg font-normal text-soft">MRP ₹1,999</s></p>
      <p className="mt-1">In stock. 20% off with code GLOW20.</p>
      <p className="mt-6 text-soft">Helps reduce the look of dark spots with regular use. Dermatologically tested.</p>
    </main>
  );
}
