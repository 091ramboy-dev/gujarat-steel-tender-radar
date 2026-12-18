import '@fontsource-variable/inter/index.css'
import './style.css'
export const metadata = {
  title: 'Gujarat Steel Tender Radar · Aarti Enterprise',
  description: 'Private tender and business enquiry workspace',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'
export default function Layout({ children }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  )
}
