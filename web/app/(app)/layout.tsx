import Link from "next/link";
import { NavLink } from "@/components/nav-link";
import { Logo } from "@/components/ui";
import { signOut } from "@/lib/actions/auth";
import { can, requireUser } from "@/lib/auth";

const ROLES = { reviewer: "Reviewer", manager: "Campaign manager", legal: "Legal", admin: "Admin" };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[96rem] flex-wrap items-center gap-x-6 gap-y-1 px-5 py-2.5">
          <Link href="/" aria-label="Cutcheck, all campaigns"><Logo /></Link>
          <nav className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto sm:flex-1">
            <NavLink href="/campaigns" also="/cuts">Campaigns</NavLink>
            {can.rule(user) && <NavLink href="/legal">Legal</NavLink>}
            <NavLink href="/brands">Brands</NavLink>
            <NavLink href="/rules">Rules</NavLink>
            {can.administer(user) && <NavLink href="/admin">Settings</NavLink>}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-soft">
            <span>{user.name}, {ROLES[user.role].toLowerCase()}</span>
            <form action={signOut}><button className="btn-quiet font-medium text-link hover:underline">Sign out</button></form>
          </div>
        </div>
      </header>
      {children}
    </>
  );
}
