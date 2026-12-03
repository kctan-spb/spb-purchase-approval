import { redirect } from "next/navigation";
import { Sidebar } from "@/components/shell/Sidebar";
import { getCurrentUser } from "@/lib/auth";
import { countDecidablePending } from "@/features/approvals/data";
import { countPaymentsToDo } from "@/features/payments/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Badge on "Approvals": pending requests this approver may decide. Nothing is shown to staff.
  // Badge on "Payments": approved MYR requests still needing payee details or a listing (Finance/admin only).
  const [pendingCount, paymentsCount] = await Promise.all([
    user.canApprove ? countDecidablePending(user) : 0,
    user.isFinance ? countPaymentsToDo() : 0,
  ]);

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <Sidebar
        user={{
          name: user.name,
          email: user.email,
          role: user.role,
          canApprove: user.canApprove,
          isAdmin: user.isAdmin,
          isFinance: user.isFinance,
        }}
        pendingCount={pendingCount}
        paymentsCount={paymentsCount}
      />
      <main className="min-w-0 flex-1 px-[max(1rem,env(safe-area-inset-left))] pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-10">
        {children}
      </main>
    </div>
  );
}
