import puppeteer from 'puppeteer';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import os from 'os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(__dirname, 'probation-review.html');
const outputPath = path.join(__dirname, '转正述职答辩-杨可.pdf');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slides-'));

(async () => {
    const browser = await puppeteer.launch({
        headless: 'new',
        executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        protocolTimeout: 180000
    });

    const page = await browser.newPage();

    // 16:9 presentation aspect ratio
    const width = 1440;
    const height = 810;
    await page.setViewport({ width, height, deviceScaleFactor: 2 });

    await page.goto(`file://${htmlPath}`, { waitUntil: 'networkidle0', timeout: 30000 });

    // Wait for fonts
    await page.waitForFunction(() => document.fonts.ready);
    await new Promise(r => setTimeout(r, 1500));

    // Get slide count
    const slideCount = await page.evaluate(() => document.querySelectorAll('.slide').length);
    console.log(`Found ${slideCount} slides`);

    // Make all slides visible and disable scroll-snap
    await page.evaluate(() => {
        document.documentElement.style.scrollSnapType = 'none';
        document.querySelectorAll('.slide').forEach(s => s.classList.add('visible'));
    });
    await new Promise(r => setTimeout(r, 500));

    // Wait for ALL images to fully load
    await page.evaluate(async () => {
        const images = Array.from(document.querySelectorAll('img'));
        await Promise.all(images.map(img => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise((resolve) => {
                img.addEventListener('load', resolve);
                img.addEventListener('error', resolve);
                const src = img.src;
                img.src = '';
                img.src = src;
            });
        }));
    });
    console.log('All images loaded');
    await new Promise(r => setTimeout(r, 1000));

    // Capture each slide and save to temp file
    const screenshotPaths = [];
    for (let i = 0; i < slideCount; i++) {
        await page.evaluate((idx) => {
            const slide = document.querySelectorAll('.slide')[idx];
            slide.scrollIntoView({ behavior: 'instant', block: 'start' });
        }, i);
        await new Promise(r => setTimeout(r, 600));

        // Wait for images within this slide
        await page.evaluate((idx) => {
            const slide = document.querySelectorAll('.slide')[idx];
            const imgs = slide.querySelectorAll('img');
            return Promise.all(Array.from(imgs).map(img => {
                if (img.complete && img.naturalWidth > 0) return Promise.resolve();
                return new Promise(resolve => {
                    img.addEventListener('load', resolve);
                    img.addEventListener('error', resolve);
                });
            }));
        }, i);

        const filePath = path.join(tmpDir, `slide-${i}.png`);
        const slideEl = (await page.$$('.slide'))[i];
        await slideEl.screenshot({ type: 'png', path: filePath });
        screenshotPaths.push(filePath);
        console.log(`Captured slide ${i + 1}/${slideCount} -> ${filePath}`);
    }

    // Create PDF page referencing local files (no base64 bloat)
    const pdfPage = await browser.newPage();
    await pdfPage.setViewport({ width, height });

    const imgTags = screenshotPaths.map(p =>
        `<div class="page"><img src="file://${p}"></div>`
    ).join('\n');

    const htmlContent = `<!DOCTYPE html>
<html><head><style>
    * { margin: 0; padding: 0; }
    body { background: #0c0c0c; }
    .page {
        width: ${width}px;
        height: ${height}px;
        page-break-after: always;
        page-break-inside: avoid;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .page:last-child { page-break-after: auto; }
    img { width: 100%; height: 100%; object-fit: contain; }
    @media print {
        .page { page-break-after: always; page-break-inside: avoid; }
        .page:last-child { page-break-after: auto; }
    }
</style></head><body>
${imgTags}
</body></html>`;

    await pdfPage.goto(`data:text/html,${encodeURIComponent('')}`, { waitUntil: 'load' });
    // Write the HTML to a temp file and load it (avoids data URI limits)
    const tmpHtml = path.join(tmpDir, 'pdf-layout.html');
    fs.writeFileSync(tmpHtml, htmlContent);
    await pdfPage.goto(`file://${tmpHtml}`, { waitUntil: 'networkidle0', timeout: 60000 });

    // Wait for all images to render
    await pdfPage.evaluate(async () => {
        const images = Array.from(document.querySelectorAll('img'));
        await Promise.all(images.map(img => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise(resolve => {
                img.addEventListener('load', resolve);
                img.addEventListener('error', resolve);
            });
        }));
    });
    await new Promise(r => setTimeout(r, 1000));

    await pdfPage.pdf({
        path: outputPath,
        width: `${width}px`,
        height: `${height}px`,
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 }
    });

    console.log(`PDF saved to: ${outputPath}`);

    // Cleanup
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log('Temp files cleaned up');
})();
