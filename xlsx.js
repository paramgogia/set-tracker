// Minimal .xlsx writer: an uncompressed ZIP of XML parts. No dependencies, works offline.
const enc = new TextEncoder();
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = b => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

function zip(files) {
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x800, true);
    common.setUint16(8, 0x21, true); // fixed valid DOS date: 1980-01-01
    common.setUint32(10, crc32(d), true);
    common.setUint32(14, d.length, true);
    common.setUint32(18, d.length, true);
    common.setUint16(22, n.length, true);
    const c = new Uint8Array(common.buffer);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), c, n, d);
    central.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), c, new Uint8Array(tail.buffer), n);
    offset += 30 + n.length + d.length;
    centralSize += 46 + n.length;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, e.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xml = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Excel stores wall-clock dates as days since 1899-12-30.
// Excel stores dates as days since 1899-12-30. Keys are YYYY-MM-DD.
const day = k => Date.parse(k + 'T00:00:00Z') / 864e5 + 25569;
const str = (ref, v, s) => `<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
const num = (ref, v, s) => `<c r="${ref}" s="${s}"><v>${v}</v></c>`;

// sheets: { name, title, cols: [[heading, width, 'date' | 'number' | 'decimal' | 'text']], rows }
export function toXlsx(sheets) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const xf = (fmt, font, fill, border, h = 'left', wrap = '') => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center"${wrap}/></xf>`;
  const sheetXml = ({ title, cols, rows }) => {
    const L = i => 'ABCDEFGHIJ'[i], last = rows.length + 2;
    const cell = (v, i, r) => v === '' || v == null ? `<c r="${L(i)}${r}" s="5"/>`
      : cols[i][2] === 'date' ? num(L(i) + r, day(v), 2)
      : cols[i][2] === 'decimal' ? num(L(i) + r, v, 4)
      : cols[i][2] === 'number' ? num(L(i) + r, v, 5) : str(L(i) + r, v, 5);
    return `${head}<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c[1]}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1" ht="28" customHeight="1">${str('A1', title, 7)}</row><row r="2" ht="22" customHeight="1">${cols.map((c, i) => str(L(i) + 2, c[0], 1)).join('')}</row>${rows.map((row, j) => `<row r="${j + 3}">${row.map((v, i) => cell(v, i, j + 3)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A2:${L(cols.length - 1)}${last}"/><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  };
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xml(s.name)}'!$A$2:$${'ABCDEFGHIJ'[s.cols.length - 1]}$${s.rows.length + 2}</definedName>`).join('')}${sheets.map((s, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xml(s.name)}'!$1:$2</definedName>`).join('')}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${head}<styleSheet xmlns="${ns}"><numFmts count="3"><numFmt numFmtId="164" formatCode="mm\\/dd\\/yy"/><numFmt numFmtId="165" formatCode="h:mm\\ AM/PM"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF26292C"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFECEEED"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFBFC8C4"/></left><right style="thin"><color rgb="FFBFC8C4"/></right><top style="thin"><color rgb="FFBFC8C4"/></top><bottom style="thin"><color rgb="FFBFC8C4"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9">${xf(0, 0, 0, 0)}${xf(0, 1, 2, 1)}${xf(164, 0, 0, 1)}${xf(165, 0, 0, 1)}${xf(166, 0, 0, 1)}${xf(0, 0, 0, 1, 'left', ' wrapText="1"')}${xf(166, 2, 3, 1)}${xf(0, 3, 0, 0)}${xf(0, 2, 3, 1)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}
