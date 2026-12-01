import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { isDaytimeHour } from "../src/lib/date";
import { Greeting, GreetingSticker } from "../src/pages/Dashboard";

function localAt(hour: number, minute = 0, second = 0): Date {
  return new Date(2026, 11, 1, hour, minute, second, 0);
}

function renderGreetingHtml(now: Date): string {
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(Greeting, { getNow: () => now })),
  );
}

function renderStickerHtml(isDay: boolean): string {
  return renderToStaticMarkup(createElement(GreetingSticker, { isDay, className: "size-[152px]" }));
}

export async function runGreetingStickerTests() {
  let passed = 0;
  const run = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  run("1. Local time boundaries follow 6:00 AM–5:59 PM (Sun) and 6:00 PM–5:59 AM (Moon)", () => {
    assert.equal(isDaytimeHour(localAt(5, 59)), false, "5:59 AM should be Moon");
    assert.equal(isDaytimeHour(localAt(6, 0)), true, "6:00 AM should be Sun");
    assert.equal(isDaytimeHour(localAt(12, 0)), true, "12:00 PM should be Sun");
    assert.equal(isDaytimeHour(localAt(17, 59)), true, "5:59 PM should be Sun");
    assert.equal(isDaytimeHour(localAt(18, 0)), false, "6:00 PM should be Moon");
    assert.equal(isDaytimeHour(localAt(23, 59)), false, "11:59 PM should be Moon");
    assert.equal(isDaytimeHour(localAt(0, 0)), false, "12:00 AM should be Moon");
  });

  run("2. Daytime Greeting renders new Sun asset (mylifehub_sun) and both Clouds (mylifehub_cloud)", () => {
    for (const d of [localAt(6, 0), localAt(11, 17), localAt(17, 59)]) {
      const html = renderGreetingHtml(d);
      assert.match(html, /data-sticker="sun"/);
      assert.doesNotMatch(html, /data-sticker="moon"/);
      assert.match(html, /home-sticker-sun/);
      assert.match(html, /mylifehub_sun/);
      assert.match(html, /home-sky-cloud-1/);
      assert.match(html, /home-sky-cloud-2/);
      assert.equal((html.match(/data-cloud=/g) ?? []).length, 2, "both Clouds should render");
      assert.equal((html.match(/<img[^>]*mylifehub_cloud/g) ?? []).length, 2, "both Clouds should use the new Cloud artwork");
    }
  });

  run("3. Nighttime Greeting renders new Moon asset (mylifehub_moon) while keeping both Clouds (mylifehub_cloud)", () => {
    for (const d of [localAt(18, 0), localAt(22, 30), localAt(5, 59)]) {
      const html = renderGreetingHtml(d);
      assert.match(html, /data-sticker="moon"/);
      assert.doesNotMatch(html, /data-sticker="sun"/);
      assert.match(html, /home-sticker-moon/);
      assert.match(html, /mylifehub_moon/);
      assert.match(html, /home-sky-cloud-1/);
      assert.match(html, /home-sky-cloud-2/);
      assert.equal((html.match(/data-cloud=/g) ?? []).length, 2, "both Clouds should render");
      assert.equal((html.match(/<img[^>]*mylifehub_cloud/g) ?? []).length, 2, "both Clouds should use the new Cloud artwork");
    }
  });

  run("4. GreetingSticker uses new folder assets cleanly without legacy sun.png/moon.png", () => {
    const sunHtml = renderStickerHtml(true);
    const moonHtml = renderStickerHtml(false);
    assert.match(sunHtml, /mylifehub_sun/);
    assert.doesNotMatch(sunHtml, /\/sun(-[A-Za-z0-9]+)?\.png/);
    assert.match(moonHtml, /mylifehub_moon/);
    assert.doesNotMatch(moonHtml, /\/moon(-[A-Za-z0-9]+)?\.png/);
  });

  console.log(`\n${passed} static Greeting sticker tests passed.`);
}
