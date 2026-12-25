import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1>There is nothing here.</h1>
      <p className="mt-3 text-soft">The link may be old, or your account does not have access to this page.</p>
      <Link href="/" className="btn mt-6">Go to your campaigns</Link>
    </main>
  );
}
