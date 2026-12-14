// Rasterize the existing cat-and-book motif for Expo's launcher and splash assets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const assets = path.resolve(__dirname, '../assets');
const background = '#FBDA58';
const ink = '#1D2030';
const book = '#E3321F';
const paper = '#FFF0B8';
// The tracing follows brand-mark.png's upright ear, folded ear, eyes, paw and open book.
const layers = [
  [ink, 'M288 622 C289 590 297 553 311 513 C307 402 327 271 386 195 C398 179 408 175 421 184 C468 223 532 309 566 390 C623 375 671 386 717 395 C759 359 817 325 875 315 C929 305 964 328 1004 424 C1017 454 966 451 926 437 C916 434 906 424 902 415 C897 404 892 407 896 419 C901 427 912 437 922 441 C908 467 900 487 901 505 C922 544 935 584 938 632 L629 778 Z'],
  [background, 'M388 552 C445 511 497 515 560 544 C537 550 533 586 548 607 C566 633 601 613 605 581 C612 592 617 603 620 611 C548 655 440 632 388 562 Q383 557 388 552 Z', 'erase'],
  [background, 'M686 611 C714 555 771 519 833 519 C811 524 803 563 824 583 C844 601 869 577 868 542 Q875 549 879 558 C844 608 757 637 690 617 Q684 615 686 611 Z', 'erase'],
  [paper, 'M223 681 Q221 665 243 664 C407 656 557 671 629 744 C695 677 836 647 965 623 C990 619 1007 635 1010 656 L975 933 Q971 952 951 960 L629 1064 L280 992 Q260 987 256 967 Z'],
  [book, 'M226 689 C384 690 552 711 625 767 C716 721 871 664 997 648 Q1018 645 1015 665 L974 939 Q971 958 950 965 L633 1063 Q622 1067 612 1064 L287 993 Q266 987 262 968 L216 713 Q211 688 226 689 Z'],
  [ink, 'M623 768 L635 765 L624 1065 L612 1065 Z', 'erase'],
  [null, 'M203 675 C395 654 557 676 628 754 C696 686 843 650 1012 623', 'stroke'],
  [null, 'M628 752 L618 1075', 'stroke'],
  [ink, 'M242 661 C252 625 286 614 320 621 C354 627 380 654 372 687 C368 709 357 719 341 714 Q322 711 327 680 Q331 660 323 675 L318 695 Q313 713 297 712 Q275 709 283 682 Q287 662 279 676 L275 690 Q269 708 254 703 Q235 696 242 661 Z'],
];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.MOBILE_EDITOR_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
  try {
    const page = await browser.newPage();
    for (const asset of [
      { name: 'icon.png', scale: .85, tile: 'square' },
      { name: 'adaptive-icon.png', scale: .6, tile: null },
      { name: 'adaptive-icon-monochrome.png', scale: .6, tile: null, monochrome: true },
      { name: 'splash-icon.png', scale: .6, tile: 'rounded' },
    ]) {
      const render = await page.evaluate(({ asset, layers, background }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1024;
        const ctx = canvas.getContext('2d');
        if (asset.tile) {
          ctx.fillStyle = background;
          ctx.beginPath();
          if (asset.tile === 'square') ctx.rect(0, 0, 1024, 1024);
          else ctx.roundRect(128, 128, 768, 768, 140);
          ctx.fill();
        }
        ctx.translate(512, 512);
        ctx.scale(asset.scale, asset.scale);
        ctx.translate(-625, -622);
        for (const [color, points, mask] of layers) {
          if (asset.monochrome) {
            ctx.globalCompositeOperation = mask ? 'destination-out' : 'source-over';
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 25;
            if (mask === 'stroke') ctx.stroke(new Path2D(points));
            else ctx.fill(new Path2D(points));
          } else if (color) {
            ctx.fillStyle = color;
            ctx.fill(new Path2D(points));
          }
        }
        const data = ctx.getImageData(0, 0, 1024, 1024).data;
        let farthest = 0;
        for (let i = 3; i < data.length; i += 4) {
          if (!data[i]) continue;
          const pixel = (i - 3) / 4;
          farthest = Math.max(farthest, Math.hypot(pixel % 1024 + .5 - 512, Math.floor(pixel / 1024) + .5 - 512));
        }
        return { image: canvas.toDataURL('image/png').split(',')[1], farthest, cornerAlpha: data[3] };
      }, { asset, layers, background });
      assert.equal(render.cornerAlpha, asset.tile === 'square' ? 255 : 0);
      if (!asset.tile) {
        // Android's 66 dp safe circle on the 108 dp foreground layer.
        assert.ok(render.farthest <= 1024 * 33 / 108, `Adaptive artwork exceeds the safe circle: ${render.farthest}px`);
      }
      fs.writeFileSync(path.join(assets, asset.name), Buffer.from(render.image, 'base64'));
    }
    console.log('Launcher and splash assets generated. Both adaptive layers fit the safe circle.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
