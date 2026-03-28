import { chromium } from "playwright";
import fs from "fs";
import fetch from "node-fetch";
import { login } from "./login.js";

const URL = "https://grnd.gg/admin/complaints";
const CHECK_INTERVAL = 30_000;
const STORAGE_FILE = "notified_ids_2.json";
const AUTH_FILE = "auth2.json";

const DISCORD_WEBHOOK =
  "https://discord.com/api/webhooks/1474769159886999624/vktVfguu3toXf-L2CsFGeZ9QAQeE8niAq8kiuFE-lZ3kfSx_st9xXyWi43vjkq9nKnZw";
const DISCORD_ROLE_ID = process.env.DISCORD_ROLE_ID;

process.on("unhandledRejection", err => {
  console.error("❌ UNHANDLED REJECTION:", err?.stack || err);
});
process.on("uncaughtException", err => {
  console.error("❌ UNCAUGHT EXCEPTION:", err?.stack || err);
});

const notified = fs.existsSync(STORAGE_FILE)
  ? new Set(JSON.parse(fs.readFileSync(STORAGE_FILE, "utf8")))
  : new Set();

function saveNotified() {
  fs.writeFileSync(STORAGE_FILE, JSON.stringify([...notified], null, 2));
}

async function sendDiscord(c) {
  if (!DISCORD_ROLE_ID) {
    throw new Error("DISCORD_ROLE_ID не задан (нужен ID роли).");
  }

  const payload = {
    content: `<@&${DISCORD_ROLE_ID}>`,
    allowed_mentions: { roles: [DISCORD_ROLE_ID] },
    embeds: [
      {
        title: "🚨 Новая жалоба",
        color: 15158332,
        fields: [
          { name: "ID", value: `#${c.id}`, inline: true },
          { name: "От", value: c.from || "—", inline: true },
          { name: "На", value: c.on || "—", inline: true },
          { name: "Дата", value: c.date || "—" }
        ],
        footer: { text: "grnd.gg • admin panel" },
        timestamp: new Date().toISOString()
      }
    ]
  };

  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(DISCORD_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (res.ok) return;

    if (res.status === 429) {
      const retryAfterHeader = res.headers.get("retry-after");
      const retryAfterMs = retryAfterHeader
        ? Math.ceil(Number(retryAfterHeader) * 1000)
        : 3000;

      console.warn(`⚠️ Discord 429 (attempt ${attempt}/5), жду ${retryAfterMs}ms`);
      await new Promise(r => setTimeout(r, retryAfterMs));
      continue;
    }

    const text = await res.text().catch(() => "");
    throw new Error(
      `Discord webhook error ${res.status} ${res.statusText}: ${text}`.slice(0, 800)
    );
  }

  throw new Error("Discord webhook failed after retries (429)");
}

async function ensureAuthorized(page) {
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);

  const url = page.url();
  if (url.includes("/admin/complaints")) {
    return;
  }

  console.log("🔐 Сессия невалидна или истекла, пробую перелогиниться...");
  await login(page);
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
}

async function getComplaints(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);

  const selectors = [
    ".table-component-index table",
    "table",
    ".table-component-index"
  ];

  let foundSelector = null;
  for (const sel of selectors) {
    const loc = page.locator(sel);
    if (await loc.count()) {
      try {
        await loc.first().waitFor({ state: "visible", timeout: 15000 });
        foundSelector = sel;
        break;
      } catch {
        // try next selector
      }
    }
  }

  if (!foundSelector) {
    await page.screenshot({ path: "debug-no-table.png", fullPage: true }).catch(() => {});
    throw new Error(`Таблица жалоб не найдена. URL=${page.url()} TITLE=${await page.title()}`);
  }

  console.log(`✅ Таблица найдена по селектору: ${foundSelector}`);

  return await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".table-component-index table tbody tr")];
    if (!rows.length) {
      return [...document.querySelectorAll("table tbody tr")]
        .map(row => {
          const tds = row.querySelectorAll("td");
          if (tds.length < 4) return null;
          return {
            id: tds[0].innerText.trim(),
            from: tds[1].innerText.trim(),
            on: tds[2].innerText.trim(),
            date: tds[3].innerText.trim()
          };
        })
        .filter(Boolean);
    }

    return rows
      .map(row => {
        const tds = row.querySelectorAll("td");
        if (tds.length < 4) return null;
        return {
          id: tds[0].innerText.trim(),
          from: tds[1].innerText.trim(),
          on: tds[2].innerText.trim(),
          date: tds[3].innerText.trim()
        };
      })
      .filter(Boolean);
  });
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  const context = await browser.newContext(
    fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}
  );

  const page = await context.newPage();
  page.setDefaultTimeout(60000);

  console.log("🤖 Бот #2 запущен, мониторинг начат");
  console.log(`📁 auth2.json существует: ${fs.existsSync(AUTH_FILE) ? "да" : "нет"}`);

  while (true) {
    try {
      await ensureAuthorized(page);
      const complaints = await getComplaints(page);
      console.log(`📄 Найдено жалоб на странице: ${complaints.length}`);

      let sent = 0;

      for (const c of complaints) {
        if (!c?.id) continue;
        if (notified.has(c.id)) continue;

        await sendDiscord(c);
        notified.add(c.id);
        sent++;

        await new Promise(r => setTimeout(r, 400));
      }

      if (sent > 0) {
        saveNotified();
        console.log(`✅ Отправлено новых жалоб: ${sent}`);
      } else {
        console.log("⏳ Новых жалоб нет");
      }
    } catch (err) {
      console.error("❌ Ошибка:", err?.stack || err);
      console.log("🌐 URL:", page.url());
      console.log("📰 TITLE:", await page.title().catch(() => "unknown"));
      await page.screenshot({ path: "debug-error.png", fullPage: true }).catch(() => {});
    }

    await new Promise(r => setTimeout(r, CHECK_INTERVAL));
  }
})();
