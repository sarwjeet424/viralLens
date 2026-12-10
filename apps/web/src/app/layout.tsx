import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ViralLens DocChat — Private Cited RAG Workspace',
  description:
    'Upload contracts, policies, reports, and PDFs full of tables. Ask plain-language questions with exact page and source citations.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full bg-slate-950 text-slate-100 antialiased">
      <body className="h-full bg-slate-950 text-slate-100 selection:bg-indigo-500/30 selection:text-indigo-100">
        {children}
      </body>
    </html>
  );
}
