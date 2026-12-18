// File descriptors are inherited for input/output only. No shell, user filenames or app credentials.
import * as xlsx from 'xlsx-republish'
const buffers = []
let size = 0
for await (const chunk of process.stdin) {
  size += chunk.length
  if (size > 8000000) process.exit(2)
  buffers.push(chunk)
}
const file = Buffer.concat(buffers)
if (!['504b0304', 'd0cf11e0'].includes(file.subarray(0, 4).toString('hex'))) process.exit(2)
const book = xlsx.read(file, {
  type: 'buffer',
  sheetRows: 1001,
  cellFormula: false,
  cellHTML: false,
  bookVBA: false,
})
if (!book.SheetNames.length || book.SheetNames.length > 40) process.exit(2)
let total = 0
const pages = book.SheetNames.map((label) => {
  const sheet = book.Sheets[label],
    range = xlsx.utils.decode_range(sheet['!fullref'] || sheet['!ref'] || 'A1:A1')
  if (range.e.c > 255 || range.e.r > 1000) process.exit(2)
  const text = xlsx.utils.sheet_to_csv(sheet, { FS: ' | ' })
  total += text.length
  if (text.length > 80000 || total > 1000000) process.exit(2)
  return { label, text, ocr: false }
})
process.stdout.write(JSON.stringify(pages))
