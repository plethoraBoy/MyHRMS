import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";

import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  // Tenant application identity. The platform control plane (MyHRMSAdmin)
  // is a separate surface under /platform and must not label the whole app.
  title: { default: "MyHRMS", template: "%s · MyHRMS" },
  description: "Enterprise Human Resource Management System",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MyHRMS",
  },
};

export const viewport = {
  themeColor: "#0b1220",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Set the theme class before first paint: no light-theme flash and no
            hydration mismatch (the class is applied outside React's tree). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var s=localStorage.getItem("myhrms-theme")||localStorage.getItem("dorcos-theme");if(s==="dark"||(!s&&window.matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
