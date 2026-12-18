import { defaults, split, unique, src, fields, lineFields, instant } from './core.mjs'
import { z } from 'zod'
const places = [
  [
    'Ahmedabad',
    /અમદાવાદ|अहमदाबाद|\b(ahm[ae]dabad|amdavad|sanand|vatva|naroda|odhav|changodar|bavla|dholera|dholka|kathwada|viramgam|sarkhej|ahmedabad)\b/i,
  ],
  [
    'Vadodara',
    /વડોદરા|बड़ौदा|वडोदरा|\b(vadodara|baroda|savli|manjusar|makarpura|nandesari|waghodia|vaghodia|por gidc|ranoli|karjan|padra)\b/i,
  ],
  [
    'Gandhinagar',
    /ગાંધીનગર|गांधीनगर|\b(gandhinagar|chhatral|chhatraal|kalol gidc|infocity|dahegam|gift city|santej|kadi road, kalol)\b/i,
  ],
  ...[
    'Surat',
    'Mehsana',
    'Rajkot',
    'Anand',
    'Bharuch',
    'Kheda',
    'Morbi',
    'Valsad',
    'Jamnagar',
    'Kutch',
    'Panchmahal',
    'Bhavnagar',
    'Sabarkantha',
    'Navsari',
    'Junagadh',
    'Dahod',
    'Banaskantha',
    'Patan',
    'Gir Somnath',
    'Aravalli',
    'Amreli',
    'Botad',
    'Chhota Udaipur',
    'Dang',
    'Devbhoomi Dwarka',
    'Mahisagar',
    'Narmada',
    'Porbandar',
    'Surendranagar',
    'Tapi',
  ].map((x) => [x, new RegExp('\\b' + x + '\\b', 'i')]),
]
export function locate(address = '') {
  const outside =
    /\b(Mumbai|Maharashtra|Rajasthan|Delhi|Pune|Haryana|Chennai|Bengaluru|Madhya Pradesh)\b/i.test(address)
  const hits = places.filter(([, r]) => r.test(address)).map(([x]) => x)
  if (outside) return hits.length ? 'Unclear' : 'Outside Gujarat'
  return hits.length === 1
    ? hits[0]
    : hits.length
      ? 'Unclear'
      : /\bGujarat\b|ગુજરાત|गुजरात/i.test(address)
        ? 'Other Gujarat'
        : 'Unclear'
}
const products = {
  Sheet: /\bsheets?\b|શીટ|પતર|शीट|चादर/i,
  Plate: /\bplates?\b|પ્લેટ|प्लेट/i,
  Pipe: /\bpipes?\b|પાઇપ|પાઈપ|पाइप/i,
  Tube: /\btub(es?|ing)\b|ટ્યુબ|ટ્યૂબ|ट्यूब/i,
  Coil: /\bcoils?\b|કોઇલ|कॉइल/i,
  Bar: /\b(bars?|rods?)\b|સળિય|रॉड/i,
  'Cut piece': /cut[ -]?pieces?|કટ પીસ|कट पीस/i,
}
const clean = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replace(/[૦-૯०-९]/g, (x) => String((x.charCodeAt(0) % 16) - 6))
const stainless =
  /(?:stainless|inox|સ્ટેનલેસ|સ્ટેઈનલેસ|એસ\s*એસ|स्टेनलेस|एस\s*एस|\b(?:s\.?\s?s\.?|aisi|sus)(?=\W|\d|$))/i
const mild = /\bmild steel\b|\bms\b|માઇલ્ડ સ્ટીલ|माइल्ड स्टील/i
export const gradesOf = (s) =>
  unique(
    Array.from(
      clean(s)
        .toUpperCase()
        .matchAll(
          /(?:\b|SS|SUS|AISI|TP|GRADE[- ]?)(201|202|301|303|304L?|309S?|310S?|316L?|317L?|321|347|409|410|420|430|904L|2205|2507)(?![A-Z0-9]|\s*(?:MM|KG|NOS|PCS|MTR)\b)/g,
        ),
      (m) => m[1],
    ),
  )
const units = {
  piece: 'pcs',
  pieces: 'pcs',
  pc: 'pcs',
  pcs: 'pcs',
  nos: 'pcs',
  no: 'pcs',
  nosx: 'pcs',
  સંખ્યા: 'pcs',
  नग: 'pcs',
  नं: 'pcs',
  નંગ: 'pcs',
  kilograms: 'kg',
  kgs: 'kg',
  kg: 'kg',
  કિલો: 'kg',
  किलो: 'kg',
  m: 'm',
  mtr: 'm',
  mtrs: 'm',
  metres: 'm',
  metre: 'm',
  meters: 'm',
  meter: 'm',
  મીટર: 'm',
  मीटर: 'm',
  sheet: 'sheets',
  sheets: 'sheets',
  શીટ: 'sheets',
  शीट: 'sheets',
  pipe: 'pipes',
  pipes: 'pipes',
  પાઇપ: 'pipes',
  पाइप: 'pipes',
  tonnes: 't',
  mt: 't',
  plates: 'plates',
  plate: 'plates',
  tube: 'tubes',
  tubes: 'tubes',
}
const qPattern = new RegExp(
  '(?:^|[^.\\d])([0-9,]+(?:\\.\\d+)?)\\s*(' +
    Object.keys(units)
      .sort((a, b) => b.length - a.length)
      .join('|') +
    ')(?![\\p{L}\\d])',
  'iu',
)
function parseLine(item, context, cfg) {
  let s = clean(item.description || context)
  let grades = gradesOf(item.grade || s)
  // Remove tokens that are grade designations before interpreting quantities.
  const amountText = s
    .replace(/\b(?:SS|SUS|TP|AISI)\d{3,4}L?\b/gi, ' ')
    .replace(
      /(?:\b(?:SS|SUS|AISI|TP|GRADE|STAINLESS STEEL)\s*[-:]?\s*)?\b(201|202|301|303|304L?|309S?|310S?|316L?|317L?|321|347|409|410|420|430|904L|2205|2507)\b(?!\s*(?:KG|NOS|PCS|MTR|M)\b)/gi,
      ' ',
    )
    .replace(
      /\d+(?:\.\d+)?\s*(?:mm|m|ft|in)?\s*[x×*]\s*\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)?\s*(?:mm|m|ft|in)?/gi,
      ' ',
    )
    .replace(/(?:\bone|એક|एक)\s+/gi, '1 ')
  let q = amountText.match(qPattern)
  const u = (item.unit || q?.[2] || '').toLowerCase()
  let product =
    item.product ||
    Object.keys(products).find((k) => products[k].test(s)) ||
    split(cfg.products).find((k) => s.toLowerCase().includes(k.toLowerCase()))
  const found = {
    grade: grades.join(' / '),
    material: stainless.test(s) ? 'Stainless steel' : mild.test(s) ? 'Mild steel' : '',
    product,
    quantity: q?.[1].replaceAll(',', ''),
    dimensions: s.match(
      /\d+(?:\.\d+)?(?:\s*(?:mm|ft|m|in|")?\s*[x×*]\s*\d+(?:\.\d+)?){1,2}\s*(?:mm|ft|in|m|")?/i,
    )?.[0],
    thickness: s.match(/\d+(?:\.\d+)?\s*mm\s*(?:thick|thk)\w*/i)?.[0],
    diameter: s.match(
      /(?:\b(?:OD|NB|DN)\s*\d+(?:\.\d+)?\s*(?:mm|"|in)?|\d+(?:\.\d+)?\s*(?:mm|"|in)?\s*(?:OD|NB)\b)/i,
    )?.[0],
    finish: s.match(/\b(2B|BA|No\.? ?4|mirror|brushed)\b/i)?.[0],
    schedule: s.match(/\bSCH(?:EDULE)?\s*[- ]?\d+S?/i)?.[0],
    construction: s.match(/\b(seamless|welded|ERW|SMLS)\b/i)?.[0],
  }
  return {
    ...Object.fromEntries(Object.entries(found).filter(([, v]) => v)),
    ...Object.fromEntries(Object.entries(item).filter(([, v]) => v)),
    unit: units[u] || u,
  }
}
const short = z.string().trim().max(2000)
const strings = (o) => z.object(Object.fromEntries(Object.keys(o).map((k) => [k, short.optional()])))
const url = z
  .string()
  .max(2048)
  .refine(
    (x) => !x || (/^https?:\/\/[^\s]+$/i.test(x) && URL.canParse(x) && !new URL(x).username),
    'Expected an HTTP(S) link',
  )
const date = z
  .string()
  .max(40)
  .refine(
    (x) =>
      !x ||
      (/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?)?$/.test(x) &&
        Number.isFinite(Date.parse(x))),
    'Use an ISO date',
  )
export const schema = z.object({
  source: z.string().refine((x) => !!src(x)),
  sourceId: short.optional(),
  buyer: short.min(1),
  title: short.min(1),
  reference: short.optional(),
  type: z.enum(['tender', 'enquiry', 'order', 'prospect', 'award', 'indirect']),
  state: z.enum(['Open', 'Unverified', 'Closed', 'Cancelled']).default('Unverified'),
  original: z.string().max(200000).default(''),
  delivery: short.optional(),
  buyerAddress: short.optional(),
  pin: z
    .string()
    .regex(/^([1-9]\d{5})?$/)
    .optional(),
  contact: short.optional(),
  received: date.optional(),
  deadline: date.optional(),
  deadlineDate: date.optional(),
  confirmed: date.optional(),
  proof: short.optional(),
  url: url.optional(),
  links: z.array(url).max(30).default([]),
  channel: z.enum(['Direct', 'BuyLead', 'Listing', 'Unknown']).default('Unknown'),
  locked: z.boolean().default(false),
  verified: z.boolean().default(false),
  revision: z
    .enum(['Original', 'Corrigendum', 'Extension', 'Cancellation', 'Retender', 'Award', 'Correction'])
    .default('Original'),
  terms: strings(fields).default({}),
  evidence: z.record(z.string().max(100), short).default({}),
  items: z.array(strings(lineFields)).max(500).default([]),
  pages: z
    .array(z.object({ label: short, text: z.string().max(80000), ocr: z.boolean() }))
    .max(80)
    .default([]),
})
export function normalize(input, cfg = defaults) {
  const r = schema.parse(
    input.locked
      ? {
          ...input,
          title: 'Locked marketplace lead',
          buyer: 'Locked buyer',
          original: '',
          contact: '',
          links: [],
          pages: [],
          items: [],
          url: '',
        }
      : input,
  )
  if (r.deadline?.length === 10) {
    r.deadlineDate = r.deadline
    r.deadline = undefined
  }
  const priv = src(r.source).private
  if ((priv && ['tender', 'award'].includes(r.type)) || (!priv && ['enquiry', 'order'].includes(r.type)))
    throw Error('Select the corresponding public or private source')
  if (
    r.channel === 'Listing' ||
    (priv && r.type === 'enquiry' && (!r.original.trim() || r.channel === 'Unknown'))
  )
    r.type = 'prospect'
  if (r.revision === 'Award' && !priv) r.type = 'award'
  if (r.type === 'order' && (!r.proof || !r.confirmed || !r.reference || r.locked))
    throw Error('An order needs a PO or acceptance reference, evidence and confirmation date')
  if (r.locked) {
    // Only store non-personal structured facts for locked marketplace records.
    return normalizeLocked(r, cfg)
  }
  return match({ ...r, private: priv }, cfg)
}
function normalizeLocked(r, cfg) {
  const row = schema.parse({
    buyer: 'Locked buyer',
    title: 'Locked marketplace lead',
    source: r.source,
    sourceId: r.sourceId?.match(/^[a-z0-9_-]{1,36}$/i)?.[0],
    channel: r.channel,
    type: 'prospect',
    locked: true,
  })
  return match({ ...row, private: true }, cfg)
}
export function match(r, cfg) {
  const flags = [],
    reasons = []
  const district = locate(r.delivery),
    local = ['Ahmedabad', 'Gandhinagar', 'Vadodara'].includes(district)
  if (district === 'Unclear') flags.push('Verify delivery location')
  const pages = r.pages.map((p) => p.text).join('\n')
  const combined = [
    r.title,
    r.original,
    pages,
    ...r.items.flatMap((i) => [
      i.material,
      i.grade,
      i.product,
      i.description,
      i.dimensions,
      i.diameter,
      i.thickness,
    ]),
  ].join('\n')
  const text = clean(combined).replace(/https?:\/\/\S+|IITGN\/[A-Z0-9._/-]+/gi, '')
  const grades = unique([
    ...gradesOf(text),
    ...split(cfg.grades).filter((g) => !/^\d/.test(g) && text.toUpperCase().includes(g.toUpperCase())),
  ])
  const preferred = grades.filter((g) =>
    split(cfg.grades)
      .map((v) => v.toUpperCase())
      .includes(g.toUpperCase()),
  )
  const keywords = split(cfg.keywords).filter((k) => text.toLowerCase().includes(k.toLowerCase()))
  const sizes = split(cfg.sizes).filter((k) => text.toLowerCase().includes(k.toLowerCase()))
  const ss = stainless.test(text),
    ms = mild.test(text)
  const relevant = ss || (ms ? cfg.mild : !!(grades.length || keywords.length))
  const hits = unique([
    ...Object.keys(products).filter((k) => products[k].test(text)),
    ...split(cfg.products).filter((k) => text.toLowerCase().includes(k.toLowerCase())),
  ])
  const fit = hits.some((p) => split(cfg.products).some((k) => k.toLowerCase() === p.toLowerCase()))
  if (!ss && !ms && relevant) flags.push('Verify material')
  if (r.pages.some((p) => p.ocr)) flags.push('Verify OCR values against the scan')
  const head = gradesOf(r.title),
    other = gradesOf([r.original, pages, ...r.items.flatMap((i) => [i.grade, i.description])].join(' '))
  if (head.length && other.some((g) => !head.includes(g)))
    flags.push(
      'Grade conflict · ' + head.join('/') + ' vs ' + other.filter((g) => !head.includes(g)).join('/'),
    )
  if (r.deadlineDate && !r.deadline) flags.push('Verify cutoff time')
  if (r.channel === 'BuyLead' && !r.verified) flags.push('Verify the marketplace request')
  if (r.type === 'tender' && !r.verified) flags.push('Verify official notice')
  if (r.locked) flags.unshift('Restricted contact')
  if (local) reasons.push(district + ' delivery')
  if (ss) reasons.push('Stainless steel')
  if (ms && cfg.mild) reasons.push('Mild steel enabled')
  reasons.push(...grades, ...hits, ...keywords, ...sizes)
  const lines = r.pages.flatMap((p) =>
    p.text
      .split('\n')
      .flatMap((v, i) =>
        Object.values(products).some((re) => re.test(v)) || gradesOf(v).length
          ? [{ description: v.slice(0, 2000), evidence: p.label + ' · line ' + (i + 1) }]
          : [],
      ),
  )
  if (lines.length > 500) flags.push('Review full BOQ · over 500 matching lines')
  const items = (
    r.items.length
      ? r.items
      : lines.length
        ? lines.slice(0, 500)
        : [{ description: (r.title + '\n' + r.original).trim().slice(0, 2000), evidence: 'Original record' }]
  ).map((i) => parseLine(i, text, cfg))
  const exact =
    !flags.some((f) => /Grade conflict|OCR/.test(f)) &&
    relevant &&
    !!preferred.length &&
    fit &&
    (!split(cfg.sizes).length || !!sizes.length)
  return {
    ...r,
    district,
    local,
    grades,
    products: hits,
    flags,
    reasons,
    items,
    exact,
    relevant,
    deadline: instant(r.deadline),
    received: instant(r.received),
    confirmed: instant(r.confirmed),
    state: r.revision === 'Cancellation' ? 'Cancelled' : r.state,
  }
}
