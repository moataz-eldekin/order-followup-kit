// Renders the pages each sample's chart.json marks as "scanned" into page images
// (test-data/charts/<slug>/scans/page-<n>.png), the way a fax or scanner would deliver them:
// letter size at 200 dpi, a typewriter font, a slight tilt, a little blur and speckle.
// Loading the sample then reads those images with OCR, so the OCR path runs on every sample.
//
//   node scripts/make-scans.mjs            all samples
//   node scripts/make-scans.mjs 01-car     only slugs that start with this
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const DIR = path.join(process.cwd(), "test-data", "charts");
const W = 1700;
const H = 2200;
const only = process.argv[2] ?? "";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function wrap(text, width = 78) {
  const out = [];
  for (const raw of text.split("\n")) {
    let line = raw.replace(/\t/g, "    ");
    if (!line.trim()) {
      out.push("");
      continue;
    }
    while (line.length > width) {
      let cut = line.lastIndexOf(" ", width);
      if (cut < 20) cut = width;
      out.push(line.slice(0, cut));
      line = line.slice(cut).replace(/^ /, "");
    }
    out.push(line);
  }
  return out;
}

async function render(text) {
  const lines = wrap(text.replace(/\*\*/g, "").replace(/^#+\s*/gm, ""));
  const size = lines.length > 70 ? 22 : 26;
  const lead = Math.round(size * 1.45);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="100%" height="100%" fill="#fbfaf7"/>
<g font-family="Courier New, Courier, monospace" font-size="${size}" fill="#1d1d1d">
${lines.map((l, i) => `<text x="130" y="${150 + i * lead}" xml:space="preserve">${esc(l)}</text>`).join("\n")}
</g></svg>`;
  // Speckle: a few hundred dark dots, like a fax line.
  const noise = Buffer.alloc(W * H, 255);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) noise[Math.floor(rnd() * W * H)] = 60 + Math.floor(rnd() * 80);
  const speckle = await sharp(noise, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  return sharp(Buffer.from(svg))
    .composite([{ input: speckle, blend: "multiply" }])
    .rotate(0.6, { background: "#ffffff" })
    .resize(W, H, { fit: "cover" })
    .blur(0.7)
    .grayscale()
    .png()
    .toBuffer();
}

for (const slug of (await fs.readdir(DIR)).filter((s) => s.startsWith(only)).sort()) {
  const dir = path.join(DIR, slug);
  let chart;
  try {
    chart = JSON.parse(await fs.readFile(path.join(dir, "chart.json"), "utf8"));
  } catch {
    continue;
  }
  const pages = (await fs.readFile(path.join(dir, "pages.md"), "utf8")).split(/^\s*=+\s*PAGE\s+\d+\s*=+\s*$/im).slice(1).map((p) => p.trim());
  await fs.mkdir(path.join(dir, "scans"), { recursive: true });
  for (const n of chart.scanned ?? []) {
    if (!pages[n - 1]) {
      console.warn(`${slug}: page ${n} does not exist`);
      continue;
    }
    await fs.writeFile(path.join(dir, "scans", `page-${n}.png`), await render(pages[n - 1]));
    console.log(`${slug}: scans/page-${n}.png`);
  }
}
