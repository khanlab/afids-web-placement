// Makes the bundled AFIDs protocol (public/protocols/) in the page itself, in headless Chromium:
// open the 1 mm template, take the alignment from its header, load the AFIDs ground-truth .fcsv
// as a protocol, draw the thumbnails in the editor and save revision 1.
//   node scripts/make-afids-protocol.mjs BASE_URL tpl-MNI152NLin2009cAsym_res-01_T1w.nii.gz \
//        tpl-MNI152NLin2009cAsym_res-01_desc-groundtruth_afids.fcsv outdir
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const [base, template, fcsv, outdir] = process.argv.slice(2);
mkdirSync(outdir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("dialog", (d) => void (/Resume the unsaved edits/.test(d.message()) ? d.dismiss() : d.accept()));
const text = (s) => page.textContent(s);
await page.goto(base + "/index.html");
await page.setInputFiles("#file-input", template);
await page.waitForSelector("#stepbar:not([hidden])", { timeout: 300000 });
if (!(await page.isChecked("#confirmed"))) await page.check("#confirmed");
await page.click("#next-step");
await page.waitForFunction(() => /header/i.test(document.getElementById("align-status").textContent ?? ""), null, { timeout: 120000 });
console.log("template:", await page.inputValue("#align-template"), "|", await text("#align-info"));
await page.click("#align-accept");
await page.setInputFiles("#protocol-input", fcsv);
await page.waitForSelector("#annotate:not([hidden])");
console.log(await text("#protocol-label"));
await page.fill("#rater", "afids-gt");
await page.check("#edit-mode");
await page.click("#start");
await page.waitForFunction(() => / read in /.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 120000 });
await page.click("#ed-thumbs");
await page.waitForFunction(() => /^Drew \d+ thumbnails/.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 300000 });
await page.screenshot({ path: `${outdir}/editor.png` });
await page.fill("#ed-id", "afids");
await page.fill("#ed-note", "The 32 AFIDs at the AFIDs ground truth on MNI152NLin2009cAsym (afids/tpl-MNI152NLin2009cAsym); definitions in the AFIDs human protocol.");
const downloads = [];
page.on("download", (d) => downloads.push(d));
await page.click("#ed-save");
await page.waitForFunction(() => /^Saved /.test(document.getElementById("lm-status").textContent ?? ""), null, { timeout: 300000 });
await page.waitForTimeout(1500);
for (const d of downloads) await d.saveAs(`${outdir}/${d.suggestedFilename()}`);
console.log(await text("#lm-status"));
await browser.close();
