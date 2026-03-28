import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log("👉 Открыл grnd.gg/auth. Войди вторым аккаунтом вручную.");
  console.log("👉 Я сохраню auth2.json только когда появится connect.sid на grnd.gg.");

  await page.goto("https://grnd.gg/auth", { waitUntil: "domcontentloaded" });

  while (true) {
    const cookies = await context.cookies("https://grnd.gg");
    const sid = cookies.find(
      c => c.name === "connect.sid" && (c.domain === "grnd.gg" || c.domain.endsWith(".grnd.gg"))
    );

    if (sid) {
      await context.storageState({ path: "auth2.json" });
      console.log("✅ auth2.json сохранён (connect.sid найден)");
      break;
    }

    console.log("⏳ connect.sid ещё нет. Войди и дождись редиректа на сайт, я жду...");
    await page.waitForTimeout(2000);
  }

  await browser.close();
})();
