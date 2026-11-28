// 读"成品文件"：解析真实 .pptx，把每一页的文字读出来。
// 自带最小 ZIP 读取器；解压用平台自带的 DecompressionStream（浏览器与 Node 都有），
// 因此这份 core 不依赖任何 node: 模块，可以随 bundle 一起发布。

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'function') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  // 兜底：老 Node 环境（只有 Node 会走到这里）
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.inflateRawSync(bytes));
}

/** 解析 zip 目录，返回 Map<文件名, Uint8Array> */
export async function readZip(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 zip/pptx：找不到目录结尾');

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const files = new Map();
  let p = cdOffset;

  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== SIG_CEN) break;
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));

    if (view.getUint32(localOffset, true) === SIG_LOC) {
      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(dataStart, dataStart + compSize);
      files.set(name, method === 0 ? raw : await inflateRaw(raw));
    }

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

const decoder = new TextDecoder();

/** 从字节解析整份 pptx（浏览器 / Node 通用，异步） */
export async function readPptxBuffer(buf) {
  const zip = await readZip(buf);
  const slideNums = [...zip.keys()]
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter(Boolean)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);

  const slides = [];
  for (const n of slideNums) {
    const xml = decoder.decode(zip.get(`ppt/slides/slide${n}.xml`));
    const notesBuf = zip.get(`ppt/notesSlides/notesSlide${n}.xml`);
    slides.push(parseSlideXml(xml, n, notesBuf ? decoder.decode(notesBuf) : ''));
  }
  return { slides, count: slides.length };
}

/** 从磁盘解析（仅 Node 用；浏览器请用 readPptxBuffer） */
export async function readPptxFile(filePath) {
  const fs = await import('node:fs/promises');
  const buf = await fs.readFile(filePath);
  return readPptxBuffer(buf);
}

const clip = (s, n) => {
  const chars = [...String(s ?? '').trim()];
  return chars.length <= n ? chars.join('') : chars.slice(0, n - 1).join('') + '…';
};

/**
 * 解析结果 → 本体的页面（只导文字，超限截断并计数）。
 * 工具层和 UI 共用这一份映射，避免两处行为分叉。
 */
export function toPages(parsed, limits = { title: 24, lead: 40, bullet: 32, bullets: 3, notes: 200 }) {
  let truncated = 0;
  const pages = parsed.slides.map((s, i) => {
    const paras = s.paragraphs.map((p) => p.text);
    let lead = '';
    let bullets = paras;
    if (paras.length >= 4) {
      lead = clip(paras[0], limits.lead);
      bullets = paras.slice(1);
    }
    if (bullets.length > limits.bullets) truncated += 1;
    return {
      title: clip(s.title || `第 ${i + 1} 页`, limits.title),
      lead,
      bullets: bullets.slice(0, limits.bullets).map((b) => clip(b, limits.bullet)),
      notes: clip(s.notes, limits.notes),
      layoutHint: i === 0 ? 'hero' : 'text-only',
    };
  });
  return { pages, truncated };
}
