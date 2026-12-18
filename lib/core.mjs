export const districts = ['Ahmedabad', 'Vadodara', 'Gandhinagar']
export const types = {
  tender: 'Direct public purchase',
  enquiry: 'Private enquiry',
  order: 'Confirmed order',
  indirect: 'Indirect project',
  award: 'Award / history',
  prospect: 'Unverified prospect',
}
export const workflows = ['Reviewing', 'Quoted', 'Won', 'Lost', 'Expired', 'Skipped']
export const defaults = {
  grades: '304, 316L',
  products: 'Sheet, Plate, Pipe, Tube',
  sizes: '',
  keywords: '',
  mild: false,
  wide: false,
  daily: '08:00',
  weekly: '08:30',
  monthly: '09:00',
  recipients: '',
}
export const lineFields = {
  description: 'Description',
  material: 'Material',
  grade: 'Grade',
  product: 'Product',
  dimensions: 'Dimensions',
  thickness: 'Thickness',
  diameter: 'OD / NB',
  finish: 'Finish',
  schedule: 'Schedule',
  construction: 'Welded / seamless',
  quantity: 'Quantity',
  unit: 'Unit',
  make: 'Approved / preferred make',
  mtc: 'MTC / test certificates',
  inspection: 'Inspection',
  delivery: 'Delivery requirements',
  separate: 'Separate quote allowed',
  evidence: 'Page / BOQ row',
}
export const fields = {
  department: 'Department',
  instrument: 'Tender / RFQ type',
  issue: 'Issue date',
  prebid: 'Pre-bid meeting',
  opening: 'Bid opening',
  value: 'Estimate / budget',
  fees: 'Fees',
  emd: 'EMD / exemptions',
  security: 'Securities',
  taxes: 'Taxes',
  freight: 'Freight',
  payment: 'Payment terms',
  warranty: 'Warranty',
  penalties: 'Penalties',
  timeline: 'Delivery timeline',
  offerValidity: 'Bid / offer validity',
  contractValidity: 'Contract validity',
  eligibility: 'Eligibility',
  experience: 'Experience / turnover',
  authorization: 'OEM / dealer authorization',
  registration: 'Registration',
  documents: 'Required documents',
  route: 'Submission route',
  role: 'Contact role',
  contactSource: 'Contact source',
  lastInteraction: 'Last interaction',
  retender: 'Previous reference',
}
export const sourceList = [
  [
    'vmc',
    'Vadodara Municipal Corporation',
    'https://vmc.gov.in/tenders.aspx',
    'Public tender advertisements only. Verify project sites and submission cutoffs in the linked documents.',
    'index',
  ],
  [
    'gsfc',
    'GSFC',
    'https://www.gsfclimited.com/tendering',
    'Public tendering page. Verify delivery sites and deadlines in each notice.',
    'index',
  ],
  [
    'gacl',
    'GACL',
    'https://gacl.com/tenders/',
    'List of open tenders. Date-only closing information needs verification.',
    'index',
  ],
  [
    'iit',
    'IIT Gandhinagar',
    'https://iitgn.ac.in/tender/mmonline/1',
    'First page of online tenders. Verify delivery and all linked documents.',
    'index',
  ],
  ['iitoff', 'IITGN Offline', 'https://iitgn.ac.in/tender/mm/1', 'First page of offline notices.', 'index'],
  [
    'dairy',
    'Dudhsagar Dairy',
    'https://dudhsagardairy.coop/tenders/',
    'Public tender table only. Vendor RFQs on nProcure require separate access.',
    'index',
  ],
  [
    'nprocure',
    'nProcure',
    'https://tender.nprocure.com/',
    'Upload an official Gujarat nProcure notice or BOQ. Check amendments on the portal.',
  ],
  ['gem', 'GeM', 'https://gem.gov.in/', 'Use an authorized bid download and supply the official bid link.'],
  ['cppp', 'CPPP', 'https://eprocure.gov.in/cppp/', 'Import official notice and amendments from the portal.'],
  [
    'gsecl',
    'GSECL',
    'https://www.gsecl.in/tenders',
    'Import the official GUVNL tender and verify the project site.',
  ],
  [
    'official',
    'Official RFQ',
    '',
    'Government bodies, PSUs, dairies and manufacturers. Import the published notice.',
  ],
  [
    'indiamart',
    'IndiaMART',
    'https://help.indiamart.com/knowledge-base/im-lms-leads-api/',
    'Seller-authorized Lead Manager API or seller export only. Verify account scope before enabling. No credit actions.',
    'lms',
  ],
  [
    'justdial',
    'Justdial',
    '',
    'Import received enquiries via export, email or call. Listings are prospects.',
    'manual',
  ],
  [
    'inbox',
    'Business inbox',
    '',
    'Connect a dedicated Gmail label, upload business enquiry files or use a signed relay.',
    'hook',
  ],
  [
    'gmail',
    'Gmail',
    'https://mail.google.com/',
    'Authorized Google Workspace or Gmail label only. Messages are filed under Business inbox or Justdial.',
    'gmail',
  ],
  ['website', 'Website', '', 'Signed server-side enquiry form or CSV import.', 'hook'],
  ['whatsapp', 'WhatsApp', '', 'Business Cloud API signed events or permissioned business export.', 'meta'],
  ['crm', 'CRM import', '', 'Upload a business CSV with stable IDs.', 'manual'],
  ['call', 'Phone call', '', 'Record a buyer request and its original wording.', 'manual'],
].map(([id, name, url, coverage, mode = 'manual']) => ({
  id,
  name,
  url,
  coverage,
  mode,
  private: ['indiamart', 'justdial', 'gmail', 'inbox', 'website', 'whatsapp', 'crm', 'call'].includes(id),
}))
export const src = (id) => sourceList.find((s) => s.id === id)
export const split = (v) =>
  String(v || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
export const day = 86400000
export const istDay = (t) => new Date(+new Date(t) + 19800000).toISOString().slice(0, 10)
export function istTime(t) {
  return new Date(+new Date(t) + 19800000).toISOString().slice(11, 16)
}
export function instant(v) {
  if (!v) return null
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?)?$/.test(v))
    v += (v.length === 10 ? 'T00:00' : '') + '+05:30'
  return new Date(v).toISOString()
}
export const fmt = (
  v,
  options = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  },
) =>
  v
    ? new Date(v)
        .toLocaleString('en-IN', { ...options, timeZone: 'Asia/Kolkata' })
        .replace(/(am|pm)\b/g, (x) => x.toUpperCase())
    : '—'
export const age = (v, now = Date.now()) => {
  if (!v) return 'Never checked'
  const m = Math.max(0, Math.floor((now - Date.parse(v)) / 60000))
  return m < 1
    ? 'Just now'
    : m < 60
      ? m + ' min ago'
      : m < 1440
        ? Math.floor(m / 60) + ' hr ago'
        : Math.floor(m / 1440) + ' d ago'
}
export function quantity(i) {
  if (!i?.quantity) return '—'
  const n = Number(i.quantity)
  return [
    Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 8 }) : i.quantity,
    n === 1 ? i.unit?.replace(/^(sheet|pipe|plate|tube|pc)s$/, '$1') : i.unit,
  ]
    .filter(Boolean)
    .join(' ')
}
export const unique = (a) => [...new Set(a.filter(Boolean))]
export function period(kind, now) {
  const today = Date.parse(instant(istDay(now))),
    t = new Date(istDay(now))
  let end = today,
    start = end - day
  if (kind === 'weekly') {
    end = today - ((t.getUTCDay() + 6) % 7) * day
    start = end - 7 * day
  }
  if (kind === 'monthly') {
    end = today - (t.getUTCDate() - 1) * day
    t.setUTCDate(1)
    t.setUTCMonth(t.getUTCMonth() - 1)
    start = +t - 19800000
  }
  return { start, end, label: istDay(start) + (kind === 'daily' ? '' : ' – ' + istDay(end - day)) }
}
export function dueKinds(cfg, now) {
  const d = new Date(istDay(now))
  return ['daily', 'weekly', 'monthly'].filter(
    (k) =>
      istTime(now) >= cfg[k] &&
      (k === 'daily' || (k === 'weekly' ? d.getUTCDay() === 1 : d.getUTCDate() === 1)),
  )
}
export function health(s, now = Date.now()) {
  if (s.state === 'failed') return 'Failed'
  if (s.enabled && s.last_ok && now - Date.parse(s.last_ok) > (s.minutes * 2 + 2) * 60000) return 'Delayed'
  if (s.enabled && !s.last_ok) return 'Awaiting check'
  if (s.enabled) return 'Connected'
  return src(s.id)?.mode === 'manual' ? 'Manual only' : 'Not configured'
}
export function status(l, now = Date.now()) {
  if (l.type === 'order') return 'Confirmed'
  if (l.type === 'award') return 'Awarded'
  if (l.state === 'Cancelled') return 'Cancelled'
  if (['Lost', 'Skipped', 'Won', 'Expired'].includes(l.stage)) return l.stage
  if (
    l.state === 'Closed' ||
    (!l.private &&
      ((l.deadline && Date.parse(l.deadline) <= now) ||
        (l.deadlineDate && !l.deadline && l.deadlineDate < istDay(now))))
  )
    return 'Expired'
  if (l.locked) return 'Locked'
  if (l.type === 'prospect') return 'Unverified'
  if (l.flags.length || (l.type === 'enquiry' && l.deadline && Date.parse(l.deadline) <= now))
    return 'Needs review'
  return l.stage || l.state
}
export function active(l, now = Date.now()) {
  return (
    ['tender', 'enquiry'].includes(l.type) &&
    l.local &&
    l.relevant &&
    !l.locked &&
    !l.flags.length &&
    l.state === 'Open' &&
    (!l.deadline || Date.parse(l.deadline) > now) &&
    !['Won', 'Lost', 'Expired', 'Skipped'].includes(l.stage) &&
    !l.stale
  )
}
export const closing = (l, n) => active(l, n) && l.deadline && Date.parse(l.deadline) - n <= 3 * day
export const due = (l, n) =>
  l.reminder &&
  Date.parse(l.reminder) <= n &&
  !['Won', 'Lost', 'Expired', 'Skipped'].includes(l.stage) &&
  !['Closed', 'Cancelled'].includes(l.state)
export function nextStep(l, n) {
  if (l.locked) return 'Check access in the seller account'
  if (['Expired', 'Cancelled', 'Awarded', 'Lost', 'Skipped', 'Won'].includes(status(l, n)))
    return 'Archive for buyer history'
  if (l.stale) return 'Verify the latest source record'
  if (l.flags.length) return l.flags[0]
  if (l.type === 'enquiry' && l.deadline && Date.parse(l.deadline) <= n)
    return 'Reconfirm the required date with the buyer'
  if (l.action) return l.action
  if (l.type === 'order') return 'Review PO and arrange delivery'
  if (l.type === 'prospect') return 'Obtain evidence of a material request'
  if (l.stage === 'Quoted') return 'Follow up on the quotation'
  if (l.type === 'enquiry')
    return l.state === 'Open' ? 'Check stock and prepare a quote' : 'Confirm the buyer still needs material'
  return 'Verify specifications and eligibility'
}
export function rank(l, n) {
  return (
    (l.local ? 35 : 0) +
    (l.exact ? 28 : l.relevant ? 12 : 0) +
    (active(l, n) ? 16 : 0) +
    Math.max(0, 20 - ((n - Date.parse(l.created)) / day) * 2) +
    (closing(l, n) ? 8 : 0)
  )
}
export function alerts(l, n) {
  const a = []
  const current =
    !l.stale &&
    !['Closed', 'Cancelled'].includes(l.state) &&
    !['Expired', 'Lost', 'Won', 'Skipped'].includes(status(l, n))
  if (
    current &&
    n - Date.parse(l.created) < day &&
    l.exact &&
    l.local &&
    !['prospect', 'award', 'order'].includes(l.type)
  )
    a.push('New match')
  if (
    current &&
    l.type === 'enquiry' &&
    l.local &&
    l.relevant &&
    l.deadline &&
    Date.parse(l.deadline) > n &&
    Date.parse(l.deadline) - n <= 2 * day &&
    l.items.some((i) => Number(i.quantity) > 0 && Number(i.quantity) <= 5)
  )
    a.push('Urgent small enquiry')
  if (l.changed && l.change !== 'Source linked' && n - Date.parse(l.changed) < 7 * day)
    a.push(l.change || 'Notice changed')
  if (closing(l, n)) a.push('Closing soon')
  if (due(l, n)) a.push('Follow-up due')
  return a
}
