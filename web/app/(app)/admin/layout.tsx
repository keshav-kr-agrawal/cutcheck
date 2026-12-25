import { NavLink } from "@/components/nav-link";
import { can, requireUser } from "@/lib/auth";

export default async function Admin({ children }: { children: React.ReactNode }) {
  await requireUser(can.administer);
  return (
    <>
      <nav className="mx-auto flex max-w-6xl gap-1 px-3 pt-5 [&_a[aria-current]]:bg-surface">
        <NavLink href="/admin/team">People</NavLink>
        <NavLink href="/admin/integrations">Connected tools</NavLink>
        <NavLink href="/admin/audit">Audit log</NavLink>
      </nav>
      {children}
    </>
  );
}
