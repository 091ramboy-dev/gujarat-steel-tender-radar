import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'csv-parse/sync'
import { simpleParser } from 'mailparser'
import { realpathSync } from 'node:fs'
import { src } from './core.mjs'
import { hash } from './db.mjs'
const exec = promisify(execFile)
async function run(command, args) {
  const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', OMP_THREAD_LIMIT: '2' }
  if (process.env.TESSDATA_PREFIX) env.TESSDATA_PREFIX = process.env.TESSDATA_PREFIX
  const { stdout } = await exec(
    'prlimit',
    ['--cpu=25', '--as=1073741824', '--fsize=32000000', '--core=0', '--', command, ...args],
    { env, timeout: 30000, maxBuffer: 4000000, killSignal: 'SIGKILL' },
  )
  return stdout
}
let active = 0
export async function extract(file, name) {
  if (file.length > 8000000) throw Error('Maximum document size is 8 MB')
  if (active >= 2) throw Error('Upload workers busy. Try again shortly.')
  active++
  try {
    return await parseDocument(file, name)
  } finally {
    active--
  }
}
function parseWorkbook(file) {
  const script = join(process.cwd(), 'scripts', 'parse-sheet.mjs')
  // Node checks both the import path and its target for installations with linked dependencies.
  const modules = join(process.cwd(), 'node_modules')
  const allowed = new Set([script, join(process.cwd(), 'package.json'), modules, realpathSync(modules)])
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [
        '--max-old-space-size=192',
        '--permission',
        ...Array.from(allowed, (path) => '--allow-fs-read=' + path),
        script,
      ],
      { env: { LANG: 'C.UTF-8' }, timeout: 15000, maxBuffer: 4000000, killSignal: 'SIGKILL' },
      (err, out) => {
        if (err)
          return reject(
            Error(
              'Upload a standard XLSX or XLS within the worksheet and size limits. Split large workbooks.',
            ),
          )
        try {
          resolve(JSON.parse(out))
        } catch {
          reject(Error('Upload could not be read as a workbook.'))
        }
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(file)
  })
}
async function parseDocument(file, name) {
  if (/\.xlsx?$/i.test(name)) return parseWorkbook(file)
  if (/\.(txt|csv)$/i.test(name)) return [{ label: name, text: file.toString(), ocr: false }]
  if (!/\.pdf$/i.test(name) || !file.subarray(0, 5).equals(Buffer.from('%PDF-')))
    throw Error('Upload a PDF, XLSX, XLS, TXT or BOQ CSV')
  const dir = await mkdtemp(join(tmpdir(), 'radar-'))
  try {
    const path = join(dir, 'document.pdf')
    await writeFile(path, file)
    const count = Number((await run('pdfinfo', [path])).match(/^Pages:\s+(\d+)/m)?.[1])
    if (!count || count > 40) throw Error('Split PDFs into files of 1–40 pages')
    const pages = []
    for (let i = 1; i <= count; i++) {
      const range = ['-f', String(i), '-l', String(i)]
      let text = await run('pdftotext', ['-layout', ...range, path, '-'])
      const ocr = text.trim().length < 40
      if (ocr) {
        const base = join(dir, 'page')
        await run('pdftoppm', ['-scale-to', '2450', '-singlefile', '-png', ...range, path, base])
        const scanned = await run('tesseract', [
          base + '.png',
          'stdout',
          '-l',
          process.env.OCR_LANGS || 'eng',
          '--psm',
          '6',
        ])
        text = scanned.trim() || text || '[Scan unreadable]'
      }
      pages.push({ label: name + ' · page ' + i, text: text.trim(), ocr })
    }
    return pages
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
export function importCSV(bytes, source) {
  const rows = parse(bytes, {
    columns: true,
    bom: true,
    trim: true,
    skip_empty_lines: true,
    max_record_size: 100000,
  })
  if (!rows.length || rows.length > 500) throw Error('Import 1–500 records')
  return rows.map((row) => {
    const r = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== ''))
    for (const k of ['terms', 'items', 'links', 'evidence']) if (r[k]) r[k] = JSON.parse(r[k])
    for (const k of ['locked', 'verified']) r[k] = /^(true|yes|1)$/i.test(r[k])
    r.source = r.source || source
    r.type = r.type || (src(r.source)?.private ? 'enquiry' : 'tender')
    return r
  })
}
// Convert HTML to text only. No remote resources are fetched or rendered.
export async function parseMail(bytes, source = 'inbox') {
  if (!bytes.length || bytes.length > 8000000) throw Error('Maximum email size is 8 MB')
  const m = await simpleParser(bytes, {
    skipHtmlToText: false,
    skipImageLinks: true,
    skipTextToHtml: true,
    maxHtmlLengthToParse: 1000000,
  })
  const body = m.text?.trim()
  if (!body || body.length > 200000) throw Error('Email needs readable text of up to 200,000 characters')
  const sender = m.from?.value[0]
  const isJD = source === 'justdial' || /@(?:[\w-]+\.)*justdial\.com$/i.test(sender?.address || '')
  const subject = m.subject?.trim() || 'Business enquiry'
  const head = subject + '\n' + body
  if (
    /\b(?:unlock (?:this |the )?(?:lead|contact|buyer)|locked (?:lead|contact)|buy ?leads?|view masked contact)\b/i.test(
      head,
    ) ||
    /@(?:[\w-]+\.)*indiamart\.com$/i.test(sender?.address || '')
  )
    throw Error('Import marketplace leads through the authorized seller route')
  const field = (labels) =>
    body.match(new RegExp('^(?:' + labels + ')\\s*[:\\-]\\s*([^\\n]{1,500})', 'im'))?.[1]?.trim()
  const delivery = field(
    'delivery (?:location|address|at|city)|deliver to|ship to|site address|project location',
  )
  const buyer = field('company(?: name)?|buyer(?: name)?|customer name|enquirer name|name')
  const contact = [
    field('mobile(?: no\\.?)?|phone(?: number)?|contact(?: no\\.?)?'),
    field('e-?mail(?: id)?'),
  ]
    .filter(Boolean)
    .join(' ')
  const ask = field('requirement|material required|looking for|requirement details|enquiry for')
  const listing =
    /\b(?:business listing|seller listing|directory listing|promote your business|your profile|advertise with us|unsubscribe from promotional)\b/i.test(
      head,
    )
  const request =
    !listing &&
    (!!ask ||
      /\b(?:please (?:send (?:me |us )?(?:a |your )?)?(?:quote|supply|provide (?:a )?quot(?:e|ation))|(?:i|we) (?:need|require|want to buy)|quotation (?:requested|for)|request for (?:a )?quotation|rfq)\b|જોઈએ|भाव भेजें|चाहिए/i.test(
        head,
      ))
  const key = m.messageId || hash([sender?.address, m.date?.toISOString(), subject, body].join('|'))
  const evidence = 'Message-ID · ' + key
  return {
    source: isJD ? 'justdial' : 'inbox',
    sourceId: key,
    buyer: buyer || (!isJD && (sender?.name || sender?.address)) || 'Not shared',
    title: ask || subject,
    contact: contact || (!isJD && m.from?.text) || undefined,
    original: body,
    received: m.date?.toISOString(),
    delivery,
    pin: delivery?.match(/\b[1-9]\d{5}\b/)?.[0],
    buyerAddress: field('buyer address|company address'),
    type: request ? 'enquiry' : 'prospect',
    channel: listing ? 'Listing' : request ? 'Direct' : 'Unknown',
    state: 'Unverified',
    evidence: {
      title: evidence,
      original: evidence,
      ...(delivery ? { delivery: evidence + ' · delivery field' } : {}),
    },
    terms: {
      contactSource: evidence,
      ...(m.attachments?.length
        ? {
            documents: m.attachments.length + ' email attachment(s) · import authorized documents separately',
          }
        : {}),
    },
  }
}
