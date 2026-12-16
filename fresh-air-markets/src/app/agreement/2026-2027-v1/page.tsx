import type { Metadata } from "next";
import VendorAgreement from "@/components/VendorAgreement";

export const metadata: Metadata = {
  title: "Archived Vendor Agreement (v1) — Fresh Air Markets & Events",
  robots: { index: false, follow: true },
};

export default function ArchivedAgreementPage() {
  return <VendorAgreement archived />;
}
