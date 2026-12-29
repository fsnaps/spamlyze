import { monitoringEnabled } from "@/lib/monitoring/config";
import { AdminNav } from "./nav";

// Shared by every /admin page: the section menu stays put while a page's data loads.
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  const items = [
    { href: "/admin", label: "Stats" },
    { href: "/admin/reports", label: "All reports" },
    { href: "/admin/checkouts", label: "Checkouts" },
    { href: "/admin/updates", label: "Google updates" },
    ...(monitoringEnabled() ? [{ href: "/admin/monitoring", label: "Monitoring" }] : []),
    { href: "/admin/referrals", label: "Referrals" },
    { href: "/admin/outreach", label: "Outreach" },
    { href: "/admin/api", label: "API" },
  ];
  return (
    <>
      <AdminNav items={items} />
      {children}
    </>
  );
}
