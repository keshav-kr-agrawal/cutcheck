import { Logo } from "@/components/ui";
import { redeem } from "@/lib/actions/auth";

/** The link is used up by the button and not by opening the page, because mail scanners open every link. */
export default async function Confirm({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5">
      <Logo />
      <h1 className="mt-8">You are nearly in.</h1>
      <form action={redeem.bind(null, token)} className="mt-6"><button className="btn btn-main">Sign in to Cutcheck</button></form>
    </main>
  );
}
