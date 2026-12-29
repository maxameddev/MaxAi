import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MaxAI",
  description: "Start a conversation with MaxAI.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      {/* Extensions can add body attributes before React hydrates. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
