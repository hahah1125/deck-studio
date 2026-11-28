// 读"成品文件"：解析真实 .pptx，把每一页的文字读出来。
// 自带一个最小 ZIP 读取器（只用 node:zlib），所以整个工具层是同步的。
import zlib from 'node:zlib';
import fs from 'node:fs';

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

/** 解析 zip 目录，返回 Map<文件名, Buffer> */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 zip/pptx：找不到目录结尾');

  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let p = cdOffset;

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== SIG_CEN) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);

    if (buf.readUInt32LE(localOffset) !== SIG_LOC) {
      p += 46 + nameLen + extraLen + commentLen;
      continue;
    }
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    files.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));

    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

/** 一段 XML → 段落数组（含缩进层级） */
export function extractParagraphs(xml) {
  const out = [];
  const pRe = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g;
  let m;
  while ((m = pRe.exec(xml))) {
    const body = m[1];
    let text = '';
    const tRe = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
    let t;
    while ((t = tRe.exec(body))) text += decodeXml(t[1]);
    text = text.trim();
    if (!text) continue;
    const lvl = /<a:pPr[^>]*\blvl="(\d+)"/.exec(body);
    out.push({ text, level: lvl ? Number(lvl[1]) : 0 });
  }
  return out;
}

/** 一页 XML（+ 备注 XML）→ { index, title, paragraphs, notes } */
export function parseSlideXml(xml, index, notesXml = '') {
  const shapes = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>([\s\S]*?)<\/p:sp>/g)].map((m) => m[1]);
  let title = '';
  const body = [];

  for (const shape of shapes) {
    const isTitle = /<p:ph[^>]*type="(?:title|ctrTitle)"/.test(shape);
    const paras = extractParagraphs(shape);
    if (!paras.length) continue;
    if (isTitle && !title) {
      title = paras[0].text;
      body.push(...paras.slice(1));
    } else {
      body.push(...paras);
    }
  }
  if (!title && body.length) title = body.shift().text;

  return {
    index,
    title,
    paragraphs: body,
    notes: notesXml ? extractParagraphs(notesXml).map((p) => p.text).join('\n') : '',
  };
}

/** 从 Buffer 解析整份 pptx */
export function readPptxBuffer(buf) {
  const zip = readZip(buf);
  const slideNums = [...zip.keys()]
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter(Boolean)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);

  const slides = slideNums.map((n) => {
    const xml = zip.get(`ppt/slides/slide${n}.xml`).toString('utf8');
    const notesBuf = zip.get(`ppt/notesSlides/notesSlide${n}.xml`);
    return parseSlideXml(xml, n, notesBuf ? notesBuf.toString('utf8') : '');
  });

  return { slides, count: slides.length };
}

/** 从磁盘解析 */
export function readPptxFile(filePath) {
  return readPptxBuffer(fs.readFileSync(filePath));
}
