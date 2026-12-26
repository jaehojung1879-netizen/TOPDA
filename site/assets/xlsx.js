/* 엑셀(.xlsx) 파일을 브라우저에서 바로 만든다. 외부 라이브러리와 서버 전송 없음.
   TOPDA_XLSX.save('파일명', [{ name: '시트', cols: [너비…], rows: [[셀…]…], freeze: 1, filter: true }])
   셀: 문자열 · 숫자 · Date · { v: 값, f: '수식', s: 'head|headnum|title|won|date|bold|boldwon|note|text|num|pct|mid' } */
(function () {
  'use strict';
  var STYLES = ['text', 'title', 'head', 'won', 'date', 'bold', 'boldwon', 'note', 'num', 'pct', 'headnum', 'mid'];
  var esc = function (s) { return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var col = function (i) { var s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  // 엑셀 날짜 = 1899-12-30 부터의 날수. 시간대에 흔들리지 않게 연·월·일만 쓴다.
  var serial = function (d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5) + 25569; };

  function cell(c, ref) {
    var o = c !== null && typeof c === 'object' && !(c instanceof Date) ? c : { v: c };
    var v = o.v, style = o.s || (v instanceof Date ? 'date' : 'text'), s = ' s="' + STYLES.indexOf(style) + '"';
    if (v === null || v === undefined || v === '') if (!o.f) return '<c r="' + ref + '"' + s + '/>';
    if (v instanceof Date) v = serial(v);
    var f = o.f ? '<f>' + esc(o.f) + '</f>' : '';
    if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + s + '>' + f + '<v>' + v + '</v></c>';
    if (f) return '<c r="' + ref + '"' + s + ' t="str">' + f + '<v>' + esc(v || '') + '</v></c>';
    return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
  }

  function sheetXml(sh) {
    var top = sh.freeze ? '<pane ySplit="' + sh.freeze + '" topLeftCell="A' + (sh.freeze + 1) + '" activePane="bottomLeft" state="frozen"/>' : '';
    var width = Math.max.apply(null, sh.rows.map(function (r) { return r.length; }).concat(1));
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      + '<sheetViews><sheetView showGridLines="0" workbookViewId="0">' + top + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>'
      + '<cols>' + (sh.cols || [20]).map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>'
      + '<sheetData>' + sh.rows.map(function (r, i) {
        return '<row r="' + (i + 1) + '">' + r.map(function (c, j) { return cell(c, col(j) + (i + 1)); }).join('') + '</row>';
      }).join('') + '</sheetData>'
      + (sh.filter && sh.freeze ? '<autoFilter ref="A' + sh.freeze + ':' + col(width - 1) + (sh.filterTo || sh.rows.length) + '"/>' : '')
      + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="' + (width > 5 ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/></worksheet>';
  }

  var FONT = function (x) { return '<font>' + x + '<name val="맑은 고딕"/><family val="2"/></font>'; };
  var STYLE_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>'
    + '<fonts count="5">' + FONT('<sz val="10"/>') + FONT('<b/><sz val="14"/>') + FONT('<b/><sz val="10"/><color rgb="FFFFFFFF"/>') + FONT('<b/><sz val="10"/>') + FONT('<sz val="9"/><color rgb="FF6B7280"/>') + '</fonts>'
    + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill></fills>'
    + '<borders count="2"><border/><border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="' + STYLES.length + '">'
    + [[0, 0, 0, 1], [0, 1, 0, 0], [0, 2, 2, 0], [3, 0, 0, 1], [164, 0, 0, 1], [0, 3, 3, 1], [3, 3, 3, 1], [0, 4, 0, 0], [3, 0, 0, 1], [10, 0, 0, 1], [0, 2, 2, 0, 'right'], [0, 0, 0, 1, 'center']].map(function (x) {
      return '<xf numFmtId="' + x[0] + '" fontId="' + x[1] + '" fillId="' + x[2] + '" borderId="' + x[3] + '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"' + (x[4] || x[0] === 164 ? ' horizontal="' + (x[4] || 'left') + '"' : '') + '/></xf>';
    }).join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  var CRC = null;
  function crc(b) {
    if (!CRC) { CRC = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    var r = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) r = CRC[(r ^ b[i]) & 255] ^ (r >>> 8); return (r ^ 0xFFFFFFFF) >>> 0;
  }
  /** 압축하지 않는 ZIP. 표 몇 장이라 용량 차이가 없다. */
  function zip(files) {
    var enc = new TextEncoder(), parts = [], dir = [], at = 0, now = new Date();
    var time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, day = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
    var pack = function (list) { var b = new Uint8Array(list.reduce(function (a, x) { return a + x[0]; }, 0)), v = new DataView(b.buffer), p = 0; list.forEach(function (x) { if (x[0] === 2) v.setUint16(p, x[1], true); else v.setUint32(p, x[1], true); p += x[0]; }); return b; };
    files.forEach(function (f) {
      var name = enc.encode(f[0]), data = enc.encode(f[1]);
      var head = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, day], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      parts.push(pack([[4, 0x04034b50]].concat(head)), name, data);
      dir.push(pack([[4, 0x02014b50], [2, 20]].concat(head, [[2, 0], [2, 0], [2, 0], [4, 0], [4, at]])), name);
      at += 30 + name.length + data.length;
    });
    var size = dir.reduce(function (a, b) { return a + b.length; }, 0);
    return new Blob(parts.concat(dir, pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function build(sheets) {
    var X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/', M = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    var names = sheets.map(function (s, i) { return esc(String(s.name || 'Sheet' + (i + 1)).replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31)); });
    return zip([
      ['[Content_Types].xml', X + '<Types xmlns="' + P + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + M + 'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + M + 'styles+xml"/>'
        + sheets.map(function (_, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="' + M + 'worksheet+xml"/>'; }).join('') + '</Types>'],
      ['_rels/.rels', X + '<Relationships xmlns="' + P + 'relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"><sheets>' + names.map(function (n, i) { return '<sheet name="' + n + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets><calcPr fullCalcOnLoad="1"/></workbook>'],
      ['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="' + P + 'relationships">' + sheets.map(function (_, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="' + R + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + R + '/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', STYLE_XML],
    ].concat(sheets.map(function (s, i) { return ['xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s)]; })));
  }

  function save(name, sheets) {
    var url = URL.createObjectURL(build(sheets)), a = document.createElement('a');
    a.href = url; a.download = name.replace(/[\\\/?*:|"<>]/g, ' ') + '.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  window.TOPDA_XLSX = { build: build, save: save };
})();
