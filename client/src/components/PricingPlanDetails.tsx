import type { ReactNode } from "react";

export default function PricingPlanDetails({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <details className="pricing-plan-details">
    <summary><strong>{label}</strong><span>Details</span></summary>
    <div>{children}</div>
  </details>;
}
