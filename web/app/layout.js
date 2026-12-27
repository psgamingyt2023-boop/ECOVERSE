import './globals.css';

export const metadata = {
  title: 'School library records',
  description: 'Staff and student access to the school library.',
  robots: { index: false, follow: false, nocache: true, nosnippet: true }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1f3d2f'
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
