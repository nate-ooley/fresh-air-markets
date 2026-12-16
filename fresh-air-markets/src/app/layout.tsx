import type { Metadata } from "next";
import { Fraunces, Inter } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import { NORTH_PORT_HOURS } from "@/lib/north-port-hours";

const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Fresh Air Markets and Events — Southwest Florida Community Markets",
  description:
    `North Port Farmer’s Market every Saturday ${NORTH_PORT_HOURS} at US 41 & Sumter. Local vendors, food trucks, live entertainment. Apply to be a vendor or non-profit.`,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${fraunces.variable} ${inter.variable} antialiased`}>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
