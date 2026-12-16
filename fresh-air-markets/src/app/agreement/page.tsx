import type { Metadata } from "next";
import VendorAgreement from "@/components/VendorAgreement";

export const metadata: Metadata = { title: "Vendor Agreement — Fresh Air Markets & Events" };

export default function AgreementPage() {
  return <VendorAgreement />;
}
