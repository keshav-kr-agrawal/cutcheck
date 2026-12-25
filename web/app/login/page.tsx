import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm, TextField } from "@/components/form";
import { Logo } from "@/components/ui";
import { openDemo, requestLink } from "@/lib/actions/auth";
import { currentUser } from "@/lib/auth";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Sign in" };

const PROBLEMS: Record<string, string> = {
  used: "That link has been used or has expired. Ask for a new one.",
  "no-demo": "The demo has not been set up yet. Run the demo seed first.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ link?: string }> }) {
  if (await currentUser()) redirect("/");
  const problem = PROBLEMS[(await searchParams).link ?? ""];
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-12">
      <Logo />
      <h1 className="mt-8">Know what to fix before the video goes live.</h1>
      <p className="mt-3 text-soft">Drop in a cut and its brief. Get a list of findings, each with its time in the video and the rule it comes from.</p>
      {problem && <p role="alert" className="mt-6 rounded-md bg-stop-wash px-3 py-2 text-stop">{problem}</p>}
      {env.demoMode() && (
        <div className="panel mt-8 p-5">
          <h2>Look around the demo</h2>
          <p className="hint mt-1">A made-up brand with one campaign. No account needed.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <form action={openDemo.bind(null, "manager")}><button className="btn btn-main">Open as campaign manager</button></form>
            <form action={openDemo.bind(null, "legal")}><button className="btn">Open as legal</button></form>
          </div>
        </div>
      )}
      <div className="mt-8">
        <ActionForm action={requestLink} submit="Email me a sign-in link" quiet={env.demoMode()}>
          <TextField label="Work email" name="email" type="email" autoComplete="email" required />
        </ActionForm>
      </div>
    </main>
  );
}
