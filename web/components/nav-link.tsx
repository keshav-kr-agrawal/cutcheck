"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, also, exact, children }: { href: string; also?: string; exact?: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const here = exact ? path === href : path.startsWith(href) || Boolean(also && path.startsWith(also));
  return (
    <Link
      href={href}
      aria-current={here ? "page" : undefined}
      className={`rounded-md px-2.5 py-1.5 font-medium whitespace-nowrap ${here ? "bg-ground text-ink" : "text-soft hover:text-ink"}`}
    >
      {children}
    </Link>
  );
}
