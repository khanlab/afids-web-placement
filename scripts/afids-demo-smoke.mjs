// The AFIDs demo on one T1w, in headless Chromium:
//   open the T1w -> orientation from the header -> align MNI152NLin2009cAsym automatically
//   -> "AFIDs protocol" -> annotate: screenshot of a landmark -> import a ground-truth .fcsv
//   as placements -> save the alignment, placements (TSV) and Slicer files
// Compare the outputs with scripts/afids_demo_compare.py.
//   node scripts/afids-demo-smoke.mjs BASE_URL sub-XX_T1w.nii.gz groundtruth.fcsv outdir
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const [base, image, gt, outdir] = process.argv.slice(2);
mkdirSync(outdir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
page.on("dialog", (d) => void d.accept());
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${m}`);
const text = (s) => page.textContent(s);
const downloads = [];
page.on("download", (d) => downloads.push(d));
const saveDownloads = async () => {
  await page.waitForTimeout(1200);
  for (const d of downloads.splice(0)) {
    await d.saveAs(`${outdir}/${d.suggestedFilename()}`);
    log(`saved ${d.suggestedFilename()}`);
  }
};

await page.goto(base + "/index.html");
await page.screenshot({ path: `${outdir}/00_start.png` });
await page.setInputFiles("#file-input", image);
await page.waitForSelector("#stepbar:not([hidden])", { timeout: 300000 });
log(`step 1: orientation ${await page.inputValue("#orientation")}`);
await page.screenshot({ path: `${outdir}/01_check.png` });
if (!(await page.isChecked("#confirmed"))) await page.check("#confirmed");
await page.click("#next-step");
await page.waitForFunction(() => /Done in|failed/i.test(document.getElementById("align-status").textContent ?? ""), null, { timeout: 600000 });
log(`step 2: template ${await page.inputValue("#align-template")} | ${await text("#align-status")} | ${await text("#align-info")}`);
await page.screenshot({ path: `${outdir}/02_align.png` });
await page.click("#align-save");
await saveDownloads();
await page.click("#align-accept");

await page.click("#protocol-afids");
await page.waitForSelector("#annotate:not([hidden])");
log(`step 3: ${await text("#annotate-protocol")}`);
await page.fill("#rater", "demo");
await page.click("#start");
const readDone = () => page.waitForFunction(() => / read in /.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 120000 });
await readDone();
log(`${await text("#lm-title")}: ${await text("#lm-status")}`);
log(`AC-PC: ${await text("#acpc-info")}`);
await page.check("#show-init");
await page.screenshot({ path: `${outdir}/03_annotate_AFID01.png` });
// the AC-PC landmarks (AC, PC, infracollicular sulcus, genu of CC) at the ground truth
const lines = readFileSync(gt, "utf8").split("\n");
const anchors = lines.filter((l) => l.startsWith("#") || ["1", "2", "3", "19"].includes(l.split(",")[11]));
writeFileSync(`${outdir}/acpc_anchors.fcsv`, anchors.join("\n") + "\n");
await page.setInputFiles("#import-slicer", `${outdir}/acpc_anchors.fcsv`);
await page.waitForFunction(() => /Imported/.test(document.getElementById("session-info").textContent ?? ""), null, { timeout: 60000 });
log(`AC-PC: ${await text("#acpc-info")}`);
for (let i = 0; i < 3; i++) await page.click("#next");
await readDone();
log(`${await text("#lm-title")} (views in AC-PC space)`);
await page.screenshot({ path: `${outdir}/04_annotate_AFID04_acpc.png` });
for (let i = 0; i < 2; i++) await page.click("#next");
await readDone();
log(`${await text("#lm-title")}`);
await page.screenshot({ path: `${outdir}/05_annotate_AFID06_acpc.png` });
await page.uncheck("#acpc-views");
await page.waitForTimeout(800);
await page.screenshot({ path: `${outdir}/06_annotate_AFID06_imageaxes.png` });
await page.check("#acpc-views");

await page.setInputFiles("#import-slicer", gt);
await page.waitForFunction(() => /Imported/.test(document.getElementById("session-info").textContent ?? ""), null, { timeout: 60000 });
log(`${(await text("#session-info")).replace(/.*Imported/, "Imported")} | ${await text("#progress")}`);
await page.click("#export-tsv");
await saveDownloads();
await page.click("#export-slicer");
await saveDownloads();
await browser.close();
