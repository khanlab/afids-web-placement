// Editing a template protocol on the template, in headless Chromium:
//   open the template NIfTI -> step 2 takes the alignment from its header
//   load a protocol, edit: move, rename, add, remove, change a view, redraw thumbnails, save a revision
//   load the revision's .mrk.json as a protocol (Slicer import)
//   annotate with the revision and import its .mrk.json as placements: every landmark lands on its point
//   node scripts/protocol-edit-smoke.mjs BASE_URL tpl-ABAv3_anat.nii.gz template_protocol.json outdir
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const [base, image, protocolPath, outdir] = process.argv.slice(2);
mkdirSync(outdir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1150 }, deviceScaleFactor: 1, acceptDownloads: true });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
page.on("dialog", (d) => {
  console.log(`  dialog: ${d.message().slice(0, 100)}`);
  // keep no draft from an earlier run; accept everything else
  void (/Resume the unsaved edits/.test(d.message()) ? d.dismiss() : d.accept());
});
const t0 = Date.now();
const secs = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
const log = (m) => console.log(`[${secs()}] ${m}`);
const text = (sel) => page.textContent(sel);

await page.goto(base + "/index.html");
await page.setInputFiles("#file-input", image);
await page.waitForSelector("#stepbar:not([hidden])", { timeout: 300000 });
log(`step 1: orientation ${await page.inputValue("#orientation")}`);
if (!(await page.isChecked("#confirmed"))) await page.check("#confirmed");
await page.click("#next-step");
await page.waitForFunction(() => /header|Done in|failed/i.test(document.getElementById("align-status").textContent ?? ""), null, { timeout: 300000 });
log(`step 2: ${await text("#align-status")} | ${await text("#align-info")}`);
await page.screenshot({ path: `${outdir}/01_align_header.png` });
await page.click("#align-accept");

await page.setInputFiles("#protocol-input", protocolPath);
await page.waitForSelector("#annotate:not([hidden])");
log(`step 3: ${await text("#annotate-protocol")} | alignment: ${await text("#annotate-alignment")} | ${await text("#edit-mode-hint")}`);
await page.fill("#rater", "smoke");
await page.check("#edit-mode");
await page.click("#start");
const readDone = () => page.waitForFunction(() => / read in /.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 300000 });
await readDone();
const first = await text("#lm-title");
log(`editing ${first}; place button: ${await text("#place")}`);
const pngOf = async (name) => {
  const src = await page.getAttribute("#lm-ref", "src");
  if (src?.startsWith("data:image/png;base64,")) writeFileSync(`${outdir}/${name}`, Buffer.from(src.split(",")[1], "base64"));
};
await pngOf("thumb_before.png");

// move: click off-centre in the coronal view, Space
const canvas = async (i) => (await page.$$("#lm-views canvas"))[i];
const b = await (await canvas(0)).boundingBox();
await page.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.45);
await page.keyboard.press("Space");
await page.waitForTimeout(1500);
await pngOf("thumb_after.png");
// rename
await page.fill("#ed-lm-id", "renamed-1");
await page.press("#ed-lm-id", "Tab");
await page.fill("#ed-lm-name", "Renamed landmark");
// add a landmark at the cursor
await page.click("#ed-add");
await page.waitForTimeout(1500);
await page.fill("#ed-lm-id", "NEWPT");
await page.press("#ed-lm-id", "Tab");
await page.fill("#ed-lm-def", "A new point added by the smoke test.");
// next landmark: locked coronal plane; the one after: removed
await page.click("#next");
await readDone();
await page.selectOption("#ed-lm-view", "plane:coronal");
await page.waitForTimeout(1500);
log(`view of ${await text("#lm-title")}: ${await page.$eval("#ed-lm-view", (s) => s.selectedOptions[0].textContent)}`);
await page.click("#next");
const removed = await text("#lm-title");
await page.click("#ed-delete");
await page.waitForTimeout(500);
log(`removed ${removed}; ${await text("#progress")}`);
log(`changes:\n${await text("#ed-changes")}`);
await page.screenshot({ path: `${outdir}/02_editing.png` });

// redraw every thumbnail, then save the revision
const tt = Date.now();
await page.click("#ed-thumbs");
await page.waitForFunction(() => /^Drew \d+ thumbnails/.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 600000 });
log(`${await text("#lm-status")} (${((Date.now() - tt) / 1000).toFixed(1)} s)`);
await page.fill("#ed-note", "smoke test revision");
const downloads = [];
page.on("download", (d) => downloads.push(d));
await page.click("#ed-save");
await page.waitForFunction(() => /^Saved /.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 300000 });
await page.waitForTimeout(1500);
const saved = {};
for (const d of downloads) {
  const p = `${outdir}/${d.suggestedFilename()}`;
  await d.saveAs(p);
  saved[d.suggestedFilename()] = p;
}
log(`${await text("#lm-status")} | files: ${Object.keys(saved).join(", ")}`);
const jsonName = Object.keys(saved).find((n) => n.endsWith("_landmarks.json"));
const rev = JSON.parse(readFileSync(saved[jsonName], "utf8"));
log(`revision ${rev.revision}, derived_from ${JSON.stringify(rev.derived_from).slice(0, 120)}, template ${rev.template_image} sha ${String(rev.template_sha256).slice(0, 12)}…`);
log(`landmarks ${rev.landmarks.length}, thumbnails ${rev.landmarks.filter((l) => l.reference_png).length}, aliases ${JSON.stringify(rev.landmarks.filter((l) => l.aliases).map((l) => [l.id, l.aliases]))}`);
log(`change log: ${JSON.stringify(rev.changes.at(-1))}`);

// Slicer markups -> a template protocol
const mrk = saved[Object.keys(saved).find((n) => n.endsWith(".mrk.json"))];
await page.setInputFiles("#protocol-input", mrk);
await page.waitForTimeout(500);
log(`markups as a protocol: ${await text("#protocol-label")}`);

// annotate with the revision; its markups as placements land on the protocol points
await page.setInputFiles("#protocol-input", saved[jsonName]);
await page.waitForTimeout(500);
await page.uncheck("#edit-mode");
await page.fill("#session", "slicer");
await page.click("#start");
await readDone();
await page.setInputFiles("#import-slicer", mrk);
await page.waitForFunction(() => /Imported/.test(document.getElementById("session-info").textContent ?? ""), null, { timeout: 60000 });
log(`${await text("#session-info")} | ${await text("#progress")}`);
// export the placements: TSV positions should equal the protocol's template points mapped by the header
const dl2 = [];
page.on("download", (d) => dl2.push(d));
await page.click("#export-tsv");
await page.waitForTimeout(1500);
const tsvD = dl2.find((d) => d.suggestedFilename().endsWith(".tsv"));
await tsvD.saveAs(`${outdir}/${tsvD.suggestedFilename()}`);
log(`placements TSV: ${tsvD.suggestedFilename()}`);
await page.screenshot({ path: `${outdir}/03_imported.png` });
await browser.close();
