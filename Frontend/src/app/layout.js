import "./globals.css";
import { Inter } from "next/font/google";
import StyledComponentsRegistry from "../lib/AntDRegistry";
import { ConfigProvider } from "antd";
import { GlobalContextProvider } from "@/context/store";
import Script from "next/script";
import StoreProvider from "@/lib/StoreProvider";
import ImpersonationBanner from "@/components/ImpersonationBanner";
import ErrorBoundary from "@/components/ErrorBoundary";
import ErrorListener from "@/components/ErrorListener";

const inter = Inter({
  subsets: ["latin"],
  display: "swap", // 👈 improves font loading
});

export const metadata = {
  title: "TSTP App",
  description: "A LMS and Mock Test Platform",
};

function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.className}>
      <head>
        {/* MathJax setup */}
        <Script
          strategy="beforeInteractive"
          src="https://cdnjs.cloudflare.com/ajax/libs/mathjax/3.2.0/es5/startup.js"
        />
        <Script id="mathjax-config" strategy="beforeInteractive">
          {`
            window.MathJax = {
              tex: { inlineMath: [['$', '$'], ['\\\\(', '\\\\)']] },
              startup: {
                pageReady: () => {
                  return MathJax.startup.defaultPageReady().then(() => {
                    console.log('MathJax ready');
                  });
                },
              },
            };
          `}
        </Script>
        <Script
          strategy="beforeInteractive"
          src="https://cdnjs.cloudflare.com/ajax/libs/mathjax/3.2.0/es5/tex-mml-chtml.js"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                if (typeof window !== 'undefined' && window.localStorage) {
                  var s1 = window.localStorage.getItem('student_is_1to1');
                  if (s1 !== null && !document.cookie.includes('student_is_1to1=')) {
                    document.cookie = 'student_is_1to1=' + s1 + '; path=/; max-age=31536000; SameSite=Lax';
                  }
                  var sb = window.localStorage.getItem('student_credit_balance');
                  if (sb !== null && !document.cookie.includes('student_credit_balance=')) {
                    document.cookie = 'student_credit_balance=' + sb + '; path=/; max-age=31536000; SameSite=Lax';
                  }
                }
              } catch(e) {}
            `,
          }}
        />
      </head>
      <body className="bg-gray-100">
        <StoreProvider>
          <StyledComponentsRegistry>
            <ConfigProvider
              theme={{
                token: {
                  borderRadius: 8,
                  colorPrimary: "#f59403",
                  colorInfo: "#f59403",
                },
              }}
            >
           <GlobalContextProvider>
  <ErrorBoundary>
    <ErrorListener />
    <ImpersonationBanner />
    {children}
  </ErrorBoundary>
</GlobalContextProvider>

            </ConfigProvider>
          </StyledComponentsRegistry>
        </StoreProvider>
      </body>
    </html>
  );
}

export default RootLayout;
