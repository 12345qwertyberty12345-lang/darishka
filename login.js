import fs from "fs";

const AUTH_FILE = "./auth2.json";
const TARGET_URL = "https://grnd.gg/admin/complaints";

async function maybeFillDiscordLogin(page, email, password) {
  const emailInput = page.locator('input[name="email"]');
  const passInput = page.locator('input[name="password"]');
  const submitBtn = page.locator('button[type="submit"]');

  if ((await emailInput.count()) && (await passInput.count())) {
    await emailInput.first().fill(email);
    await passInput.first().fill(password);
    await submitBtn.first().click();
    await page.waitForTimeout(8000);
    return true;
  }
  return false;
}

async function maybeAuthorizeDiscordOauth(page) {
  const buttons = [
    'button[type="submit"]:has-text("Authorize")',
    'button:has-text("Авторизовать")',
    'button:has-text("Authorize")'
  ];

  for (const sel of buttons) {
    const btn = page.locator(sel);
    if (await btn.count()) {
      await btn.first().click();
      await page.waitForTimeout(6000);
      return true;
    }
  }

  return false;
}

async function maybeStartOauthFromGrnd(page) {
  const candidates = [
    'a[href*="discord.com/oauth2/authorize"]',
    'a[href*="discord"]',
    'button:has-text("Discord")',
    'button:has-text("Login")',
    'button:has-text("Войти")',
    'a:has-text("Login")',
    'a:has-text("Sign in")',
    'a:has-text("Войти")',
    'button:has-text("Sign in")'
  ];

  for (const sel of candidates) {
    const loc = page.locator(sel);
    if (await loc.count()) {
      try {
        await loc.first().click({ timeout: 3000 });
        await page.waitForTimeout(3000);
        return true;
      } catch {
        // ignore and try next
      }
    }
  }

  return false;
}

async function saveState(context) {
  await context.storageState({ path: AUTH_FILE });
}

export async function login(page) {
  const email = process.env.DISCORD_LOGIN || process.env.DISCORD_EMAIL;
  const password = process.env.DISCORD_PASSWORD;

  if (!email || !password) {
    throw new Error("Missing env vars: set DISCORD_LOGIN (or DISCORD_EMAIL) and DISCORD_PASSWORD");
  }

  console.log("🔑 Проверяю доступ к /admin/complaints");
  await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);

  for (let attempt = 1; attempt <= 8; attempt++) {
    const url = page.url();
    console.log(`🔎 login attempt ${attempt}, URL: ${url}`);

    if (url.includes("discord.com/login")) {
      console.log("🔐 Логин в Discord");
      await maybeFillDiscordLogin(page, email, password);
      continue;
    }

    if (url.includes("discord.com/oauth2") || url.includes("discord.com/api/oauth2")) {
      await maybeAuthorizeDiscordOauth(page);
      continue;
    }

    if (url.includes("grnd.gg") && !url.includes("/admin/complaints")) {
      console.log("🔗 Запускаю OAuth с сайта");
      await maybeStartOauthFromGrnd(page);
      continue;
    }

    if (url.includes("/admin/complaints")) {
      await page.waitForLoadState("domcontentloaded");
      await page.waitForTimeout(2000);
      await saveState(page.context());
      console.log("✅ Сессия сохранена в auth2.json");
      return true;
    }

    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
  }

  throw new Error(`Login flow failed; final URL: ${page.url()}`);
}

export function hasSavedAuth() {
  return fs.existsSync(AUTH_FILE);
}
