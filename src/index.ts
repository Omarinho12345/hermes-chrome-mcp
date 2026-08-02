#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { chromium, BrowserContext, Page } from "playwright-core";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

type ToolContent = any;
type ToolResult = any;

type PendingConfirmation = {
  tool: string;
  args: Record<string, unknown>;
};

const SERVER_NAME = "hermes-chrome-mcp";
const SERVER_VERSION = "0.2.0";

const SUPERVISED = process.env.SUPERVISED !== "false";

const DANGEROUS_TOOLS = new Set<string>([
  "browser.click",
  "browser.type",
  "browser.press",
  "browser.close",
]);

const pendingConfirmations = new Map<string, PendingConfirmation>();

let context: BrowserContext | null = null;
let page: Page | null = null;

const elementMap = new Map<number, string>();
let nextElementId = 1;

const TOOLS: any[] = [
  {
    name: "browser.start",
    description:
      "Start Chrome using the configured Chrome profile. Close Chrome first if using the real profile.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "browser.open",
    description: "Alias for browser.start.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "browser.goto",
    description: "Navigate the current browser tab to a URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "http or https URL",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "browser.snapshot",
    description:
      "Get a simplified snapshot of interactive page elements with IDs. Use these IDs for clicking and typing.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "browser.screenshot",
    description: "Take a PNG screenshot of the current page.",
    inputSchema: {
      type: "object",
      properties: {
        full_page: {
          type: "boolean",
          description: "Capture full scrollable page instead of viewport.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.click",
    description: "Click an element by ID from browser.snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        element_id: {
          type: "number",
          description: "Element ID from browser.snapshot",
        },
        confirm_id: {
          type: "string",
          description: "Confirmation ID returned by a previous supervised call.",
        },
      },
      required: ["element_id"],
    },
  },
  {
    name: "browser.type",
    description: "Type text into an element by ID from browser.snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        element_id: {
          type: "number",
          description: "Element ID from browser.snapshot",
        },
        text: {
          type: "string",
          description: "Text to type",
        },
        confirm_id: {
          type: "string",
          description: "Confirmation ID returned by a previous supervised call.",
        },
      },
      required: ["element_id", "text"],
    },
  },
  {
    name: "browser.press",
    description: "Press a keyboard key, for example Enter, Tab, Escape.",
    inputSchema: {
      type: "object",
      properties: {
        key: {
          type: "string",
          description: "Keyboard key name",
        },
        confirm_id: {
          type: "string",
          description: "Confirmation ID returned by a previous supervised call.",
        },
      },
      required: ["key"],
    },
  },
  {
    name: "browser.scroll",
    description: "Scroll the current page.",
    inputSchema: {
      type: "object",
      properties: {
        direction: {
          type: "string",
          enum: ["up", "down", "left", "right"],
        },
        amount: {
          type: "number",
          description: "Pixels to scroll. Default 700.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.wait",
    description: "Wait for a number of milliseconds.",
    inputSchema: {
      type: "object",
      properties: {
        ms: {
          type: "number",
          description: "Milliseconds to wait. Default 1000.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.captcha",
    description:
      "Check whether the page is showing a captcha / 'confirm you are human' challenge (e.g. Discord DM verification). Never auto-solves it — a human must solve it in the browser.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "browser.wait_captcha_solved",
    description:
      "Wait until a visible captcha challenge disappears (a human solves it in the browser). Polls every second; returns as soon as it is gone or after the timeout. Use after a send was blocked by a captcha so no pending action is lost.",
    inputSchema: {
      type: "object",
      properties: {
        timeout_ms: {
          type: "number",
          description: "Max milliseconds to wait. Default 120000.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.extract",
    description: "Extract page content.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["text", "title", "url", "html", "links"],
          description: "What to extract. Default text.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.tabs",
    description: "List, open, or switch browser tabs.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "open", "switch"],
        },
        url: {
          type: "string",
          description: "URL to open when action is open.",
        },
        index: {
          type: "number",
          description: "Tab index when action is switch.",
        },
      },
      required: [],
    },
  },
  {
    name: "browser.close",
    description: "Close the browser.",
    inputSchema: {
      type: "object",
      properties: {
        confirm_id: {
          type: "string",
          description: "Confirmation ID returned by a previous supervised call.",
        },
      },
      required: [],
    },
  },
];

function textResult(text: string): ToolResult {
  return {
    content: [
      {
        type: "text",
        text,
      },
    ],
  };
}

function errorResult(text: string): ToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text,
      },
    ],
  };
}

function jsonResult(value: unknown): ToolResult {
  return textResult(JSON.stringify(value, null, 2));
}

function imageResult(base64: string, caption?: string): ToolResult {
  const content: ToolContent[] = [];

  if (caption) {
    content.push({
      type: "text",
      text: caption,
    });
  }

  content.push({
    type: "image",
    data: base64,
    mimeType: "image/png",
  });

  return {
    content,
  };
}

function getDefaultChromeUserDataDir(): string {
  const localAppData =
    process.env.LOCALAPPDATA ||
    path.join(process.env.USERPROFILE || "C:\\Users\\Default", "AppData", "Local");

  return path.join(localAppData, "Google", "Chrome", "User Data");
}

// ─── Profile-clone workaround ─────────────────────────────────────────────────
// Chrome >= v136 refuses remote debugging when --user-data-dir points at the
// real default profile dir ("...\Chrome\User Data"). To keep using the user's
// real profile (cookies, logins) we clone "Local State" + the profile folder
// into a non-default dir and launch Playwright from the clone instead.
const DEFAULT_PROFILE_DIR_RE = /[\\/]User Data$/i;

const PROFILE_CLONE_SKIP_DIRS = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GraphiteDawnCache",
  "DawnCache",
  "Crashpad",
  "Service Worker",
  "Component Optimizer",
  "OptimizationHints",
  "Safe Browsing",
  "Media Cache",
]);

function isRealDefaultChromeDataDir(dir: string): boolean {
  return DEFAULT_PROFILE_DIR_RE.test(dir.replace(/[\\/]+$/, ""));
}

function copyFileIfNewer(src: string, dest: string): void {
  try {
    const s = fs.statSync(src);
    if (!s.isFile()) return;
    let need = true;
    try {
      const d = fs.statSync(dest);
      need = s.mtimeMs > d.mtimeMs || s.size !== d.size;
    } catch {
      /* dest missing */
    }
    if (need) fs.copyFileSync(src, dest);
  } catch {
    /* locked file (Chrome open) — skip, keep stale copy */
  }
}

async function ensureProfileClone(
  sourceUserDataDir: string,
  cloneDir: string,
  profileDirectory: string
): Promise<void> {
  fs.mkdirSync(cloneDir, { recursive: true });
  fs.mkdirSync(path.join(cloneDir, profileDirectory), { recursive: true });

  // 1) Local State — tiny, holds the cookie-encryption key; keep it fresh
  copyFileIfNewer(path.join(sourceUserDataDir, "Local State"), path.join(cloneDir, "Local State"));

  // 2) The profile folder itself (minus cache dirs)
  const srcProfile = path.join(sourceUserDataDir, profileDirectory);
  if (!fs.existsSync(srcProfile)) {
    throw new Error(`Chrome profile folder not found: ${srcProfile}`);
  }
  const stack: string[] = [srcProfile];
  while (stack.length) {
    const cur = stack.pop()!;
    const rel = path.relative(srcProfile, cur);
    const destDir = rel
      ? path.join(cloneDir, profileDirectory, rel)
      : path.join(cloneDir, profileDirectory);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue; // locked dir — skip
    }
    for (const entry of entries) {
      if (
        entry.name === "SingletonLock" ||
        entry.name === "SingletonCookie" ||
        entry.name === "SingletonSocket"
      ) {
        continue; // never carry instance locks into the clone
      }
      const srcPath = path.join(cur, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        if (PROFILE_CLONE_SKIP_DIRS.has(entry.name)) continue;
        fs.mkdirSync(destPath, { recursive: true });
        stack.push(srcPath);
      } else if (entry.isFile()) {
        copyFileIfNewer(srcPath, destPath);
      }
    }
  }
}

function getAllowedDomains(): string[] {
  return (process.env.ALLOWED_DOMAINS || "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);
}

// ─── Captcha detection ────────────────────────────────────────────────────────
// Discord (and other sites) gate actions behind a "confirm you're not a robot"
// challenge. The challenge is an overlay/iframe; the pending action (e.g. a DM
// send) only completes after a HUMAN solves it. We never auto-solve captchas —
// we detect them, surface them to the agent/user, and can wait for the user to
// solve them so no pending action is lost.
const CAPTCHA_TEXT_MARKERS = [
  "aspetta! sei un essere umano",
  "confirm you're not a robot",
  "confirm you are not a robot",
  "confirm you're human",
  "confirm you are human",
  "are you human",
  "i'm not a robot",
  "im not a robot",
  "sei un essere umano",
  "non sei un robot",
];

async function detectCaptcha(targetPage: Page): Promise<{
  present: boolean;
  provider: string | null;
  matchedText: string | null;
  iframeSrc: string | null;
}> {
  return targetPage.evaluate((markers) => {
    const lowerMarkers = markers.map((m) => m.toLowerCase());

    const iframeEls = Array.from(document.querySelectorAll("iframe"));
    const captchaIframe = iframeEls.find((f) => {
      const src = (f.getAttribute("src") || "").toLowerCase();
      const title = (f.getAttribute("title") || "").toLowerCase();
      return (
        src.includes("hcaptcha") ||
        src.includes("arkoselabs") ||
        src.includes("recaptcha") ||
        title.includes("captcha") ||
        title.includes("verifica")
      );
    });

    const captchaEl = Array.from(
      document.querySelectorAll(
        "[id*='captcha' i], [class*='captcha' i], [aria-label*='captcha' i]"
      )
    ).find((el) => {
      const rect = (el as HTMLElement).getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0
      );
    });

    const bodyText = (
      document.body && document.body.innerText
        ? document.body.innerText
        : ""
    ).toLowerCase();
    const matched = lowerMarkers.find((m) => bodyText.includes(m)) || null;

    let provider: string | null = null;
    if (captchaIframe) {
      const src = (captchaIframe.getAttribute("src") || "").toLowerCase();
      provider = src.includes("hcaptcha")
        ? "hcaptcha"
        : src.includes("arkoselabs")
          ? "arkose"
          : src.includes("recaptcha")
            ? "recaptcha"
            : "unknown-iframe";
    } else if (matched) {
      provider = "text-challenge";
    } else if (captchaEl) {
      provider = "dom-challenge";
    }

    return {
      present: Boolean(captchaIframe || captchaEl || matched),
      provider,
      matchedText: matched,
      iframeSrc: captchaIframe ? captchaIframe.getAttribute("src") : null,
    };
  }, CAPTCHA_TEXT_MARKERS);
}

// ─── Humanized typing ─────────────────────────────────────────────────────────
// Instant fill() is a strong automation signal for risk engines (Discord's
// captcha triggers). Instead we click the field and emit real key events with
// randomized per-chunk delays and occasional "thinking" pauses. Falls back to
// fill() if the element can't take keyboard input.
const TYPE_MIN_DELAY_MS = Number(process.env.TYPE_MIN_DELAY_MS || 40);
const TYPE_MAX_DELAY_MS = Number(process.env.TYPE_MAX_DELAY_MS || 160);

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function humanType(
  targetPage: Page,
  locator: any,
  text: string
): Promise<void> {
  await locator.click();

  // Clear any pre-existing content first (like the old fill() semantics)
  await targetPage.keyboard.press(
    process.platform === "darwin" ? "Meta+a" : "Control+a"
  );
  await targetPage.keyboard.press("Backspace");

  for (let i = 0; i < text.length; ) {
    const chunkSize = randInt(1, 3);
    const chunk = text.slice(i, i + chunkSize);
    i += chunkSize;
    await targetPage.keyboard.type(chunk, {
      delay: randInt(TYPE_MIN_DELAY_MS, TYPE_MAX_DELAY_MS),
    });
    // Occasionally pause longer, like a human thinking mid-message
    if (Math.random() < 0.06) {
      await targetPage.waitForTimeout(randInt(120, 450));
    }
  }
}

function assertAllowedUrl(rawUrl: string): void {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http and https URLs are allowed: ${rawUrl}`);
  }

  const allowedDomains = getAllowedDomains();

  if (allowedDomains.length === 0) {
    return;
  }

  const hostname = url.hostname.toLowerCase();

  const allowed = allowedDomains.some((domain) => {
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });

  if (!allowed) {
    throw new Error(
      `Domain not allowed: ${hostname}. Allowed domains: ${allowedDomains.join(", ")}`
    );
  }
}

async function startBrowser(): Promise<string> {
  if (context) {
    return "Browser is already started.";
  }

  const userDataDir =
    process.env.CHROME_USER_DATA_DIR && process.env.CHROME_USER_DATA_DIR.trim().length > 0
      ? process.env.CHROME_USER_DATA_DIR.trim()
      : getDefaultChromeUserDataDir();

  const profileDirectory =
    process.env.CHROME_PROFILE_DIRECTORY && process.env.CHROME_PROFILE_DIRECTORY.trim().length > 0
      ? process.env.CHROME_PROFILE_DIRECTORY.trim()
      : "Default";

  const executablePath =
    process.env.CHROME_EXECUTABLE_PATH && process.env.CHROME_EXECUTABLE_PATH.trim().length > 0
      ? process.env.CHROME_EXECUTABLE_PATH.trim()
      : undefined;

  const headless = process.env.HEADLESS === "true";

  if (!fs.existsSync(userDataDir)) {
    throw new Error(
      `Chrome user data directory not found: ${userDataDir}\n` +
        `Set CHROME_USER_DATA_DIR to your Chrome User Data folder.`
    );
  }

  // Chrome >= v136 blocks remote debugging on the real default profile dir.
  // If we're pointed at it, clone "Local State" + the profile folder into a
  // non-default dir and launch from the clone (override with
  // CHROME_PROFILE_CLONE_DIR).
  let launchUserDataDir = userDataDir;
  let cloneNote = "";
  if (isRealDefaultChromeDataDir(userDataDir)) {
    const cloneDir =
      process.env.CHROME_PROFILE_CLONE_DIR &&
      process.env.CHROME_PROFILE_CLONE_DIR.trim().length > 0
        ? process.env.CHROME_PROFILE_CLONE_DIR.trim()
        : path.join(process.env.USERPROFILE || "C:\\Users\\Default", "hermes-chrome-data");
    await ensureProfileClone(userDataDir, cloneDir, profileDirectory);
    launchUserDataDir = cloneDir;
    cloneNote = `\n(Profile cloned to ${cloneDir} — Chrome blocks remote debugging on the real profile dir)`;
  }

  try {
    context = await chromium.launchPersistentContext(launchUserDataDir, {
      channel: "chrome",
      headless,
      executablePath,
      args: [
        `--profile-directory=${profileDirectory}`,
        "--start-maximized",
        "--disable-blink-features=AutomationControlled",
        "--disable-infobars",
      ],
      viewport: null,
      ignoreDefaultArgs: ["--enable-automation"],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(
      `Failed to start Chrome.\n\n` +
        `Because this is using your real Chrome profile directly, make sure:\n` +
        `1. Chrome is fully closed.\n` +
        `2. No Chrome background processes are running.\n` +
        `3. The profile path is correct.\n\n` +
        `Chrome user data directory: ${userDataDir}\n` +
        `Chrome profile: ${profileDirectory}\n\n` +
        `Original error:\n${message}`
    );
  }

  page = context.pages()[0] || (await context.newPage());

  page.setDefaultTimeout(30000);

  context.on("close", () => {
    context = null;
    page = null;
    elementMap.clear();
    pendingConfirmations.clear();
  });

  return (
    `Browser started.\n\n` +
    `Chrome user data directory: ${launchUserDataDir}\n` +
    `Chrome profile: ${profileDirectory}\n` +
    `Headless: ${headless ? "true" : "false"}\n` +
    `Supervised: ${SUPERVISED ? "true" : "false"}` +
    cloneNote
  );
}

async function ensureBrowser(): Promise<void> {
  if (!context) {
    await startBrowser();
  }
}

async function getPage(): Promise<Page> {
  await ensureBrowser();

  if (!page) {
    throw new Error("Browser page is not available. Call browser.start first.");
  }

  return page;
}

function clearElementMap(): void {
  elementMap.clear();
  nextElementId = 1;
}

function checkConfirmation(
  toolName: string,
  args: Record<string, unknown>
): ToolResult | null {
  if (!SUPERVISED) {
    return null;
  }

  if (!DANGEROUS_TOOLS.has(toolName)) {
    return null;
  }

  const confirmId =
    typeof args.confirm_id === "string" && args.confirm_id.trim().length > 0
      ? args.confirm_id.trim()
      : undefined;

  if (confirmId) {
    const pending = pendingConfirmations.get(confirmId);

    if (!pending) {
      return errorResult(
        "Invalid or expired confirm_id. Request the action again to get a new confirmation."
      );
    }

    if (pending.tool !== toolName) {
      pendingConfirmations.delete(confirmId);

      return errorResult(`confirm_id was created for ${pending.tool}, not ${toolName}.`);
    }

    pendingConfirmations.delete(confirmId);

    return null;
  }

  const newConfirmId = randomUUID();

  pendingConfirmations.set(newConfirmId, {
    tool: toolName,
    args,
  });

  return jsonResult({
    status: "confirmation_required",
    confirm_id: newConfirmId,
    tool: toolName,
    args,
    message:
      "Ask the user to approve this browser action. If approved, call the same tool again with confirm_id.",
  });
}

async function callTool(
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const confirmation = checkConfirmation(name, args);

  if (confirmation) {
    return confirmation;
  }

  switch (name) {
    case "browser.start":
    case "browser.open": {
      return textResult(await startBrowser());
    }

    case "browser.goto": {
      const targetPage = await getPage();
      const url = String(args.url || "");

      assertAllowedUrl(url);

      await targetPage.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });

      await targetPage.waitForLoadState("load").catch(() => {});

      return textResult(
        `Navigated to ${targetPage.url()}\nTitle: ${await targetPage.title()}`
      );
    }

    case "browser.snapshot": {
      const targetPage = await getPage();

      clearElementMap();

      const rawElements: any[] = await targetPage.evaluate(() => {
        const selector = [
          "a",
          "button",
          "input",
          "textarea",
          "select",
          "summary",
          "label",
          "[role=button]",
          "[role=link]",
          "[role=tab]",
          "[role=menuitem]",
          "[role=option]",
          "[role=switch]",
          "[role=checkbox]",
          "[role=radio]",
          "[contenteditable=true]",
        ].join(",");

        const nodes = Array.from(document.querySelectorAll(selector));
        const results: any[] = [];

        function getXPath(el: Element): string {
          if (el.id) {
            const safeId = el.id.replace(/[^a-zA-Z0-9_-]/g, "");

            if (safeId && document.getElementById(safeId) === el) {
              return `//*[@id="${safeId}"]`;
            }
          }

          const parts: string[] = [];
          let current: Element | null = el;

          while (current && current.nodeType === Node.ELEMENT_NODE) {
            let index = 1;
            let sibling = current.previousElementSibling;

            while (sibling) {
              if (sibling.nodeName === current.nodeName) {
                index += 1;
              }

              sibling = sibling.previousElementSibling;
            }

            const tag = current.nodeName.toLowerCase();
            parts.unshift(`${tag}[${index}]`);
            current = current.parentElement;
          }

          return `/${parts.join("/")}`;
        }

        function isVisible(el: Element): boolean {
          const style = window.getComputedStyle(el);

          if (style.display === "none" || style.visibility === "hidden") {
            return false;
          }

          if ((el as any).disabled === true) {
            return false;
          }

          const rect = el.getBoundingClientRect();

          if (rect.width === 0 && rect.height === 0) {
            return false;
          }

          return true;
        }

        for (const el of nodes) {
          if (!isVisible(el)) {
            continue;
          }

          const tag = el.tagName.toLowerCase();

          const text = ((el as HTMLElement).innerText || el.textContent || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 140);

          const placeholder = (el as HTMLInputElement).placeholder || "";
          const ariaLabel = el.getAttribute("aria-label") || "";
          const role = el.getAttribute("role") || "";
          const type = (el as HTMLInputElement).type || "";
          const href = (el as HTMLAnchorElement).href || "";
          const value = (el as HTMLInputElement).value || "";

          results.push({
            xpath: getXPath(el),
            tag,
            role,
            text:
              value && tag === "input"
                ? `${text ? `${text} | ` : ""}value=${value}`.slice(0, 180)
                : text,
            placeholder,
            ariaLabel,
            type,
            href,
          });

          if (results.length >= 250) {
            break;
          }
        }

        return results;
      });

      const url = targetPage.url();
      const title = await targetPage.title();

      if (rawElements.length === 0) {
        return textResult(
          `URL: ${url}\nTitle: ${title}\n\nNo interactive elements found.`
        );
      }

      const lines = rawElements.map((el: any) => {
        const id = nextElementId++;
        elementMap.set(id, el.xpath);

        const label = [
          el.text,
          el.ariaLabel,
          el.placeholder,
          el.type ? `type=${el.type}` : "",
          el.href ? `href=${el.href}` : "",
        ]
          .filter(Boolean)
          .join(" | ");

        return `[${id}] <${el.tag}${el.role ? ` role=${el.role}` : ""}> ${label}`.trim();
      });

      return textResult(
        `URL: ${url}\nTitle: ${title}\n\n${lines.join("\n")}`
      );
    }

    case "browser.screenshot": {
      const targetPage = await getPage();

      const buffer = await targetPage.screenshot({
        fullPage: Boolean(args.full_page),
        type: "png",
      });

      return imageResult(
        buffer.toString("base64"),
        `Screenshot of ${targetPage.url()}`
      );
    }

    case "browser.click": {
      const targetPage = await getPage();
      const elementId = Number(args.element_id);
      const xpath = elementMap.get(elementId);

      if (!xpath) {
        return errorResult(
          `Element ID ${elementId} not found. Call browser.snapshot first.`
        );
      }

      const locator = targetPage.locator(`xpath=${xpath}`).first();

      await locator.scrollIntoViewIfNeeded();
      await locator.click({ timeout: 20000 });
      await targetPage.waitForLoadState("domcontentloaded").catch(() => {});

      return textResult(`Clicked element ${elementId}.\nURL: ${targetPage.url()}`);
    }

    case "browser.type": {
      const targetPage = await getPage();
      const elementId = Number(args.element_id);
      const text = String(args.text ?? "");
      const xpath = elementMap.get(elementId);

      if (!xpath) {
        return errorResult(
          `Element ID ${elementId} not found. Call browser.snapshot first.`
        );
      }

      const locator = targetPage.locator(`xpath=${xpath}`).first();

      await locator.scrollIntoViewIfNeeded();

      try {
        await humanType(targetPage, locator, text);
      } catch {
        // Element can't take real keyboard input — fall back to fill()
        await locator.fill(text);
      }

      return textResult(`Typed into element ${elementId}.`);
    }

    case "browser.press": {
      const targetPage = await getPage();
      const key = String(args.key || "Enter");

      await targetPage.keyboard.press(key);

      return textResult(`Pressed ${key}.`);
    }

    case "browser.scroll": {
      const targetPage = await getPage();
      const direction = String(args.direction || "down");
      const amount = Number(args.amount || 700);

      let deltaX = 0;
      let deltaY = 0;

      if (direction === "down") {
        deltaY = amount;
      } else if (direction === "up") {
        deltaY = -amount;
      } else if (direction === "right") {
        deltaX = amount;
      } else if (direction === "left") {
        deltaX = -amount;
      }

      await targetPage.evaluate(
        (delta: { x: number; y: number }) => window.scrollBy(delta.x, delta.y),
        { x: deltaX, y: deltaY }
      );

      return textResult(`Scrolled ${direction} by ${amount} pixels.`);
    }

    case "browser.wait": {
      const targetPage = await getPage();
      const ms = Number(args.ms || 1000);

      await targetPage.waitForTimeout(ms);

      return textResult(`Waited ${ms}ms.`);
    }

    case "browser.captcha": {
      const targetPage = await getPage();
      return jsonResult(await detectCaptcha(targetPage));
    }

    case "browser.wait_captcha_solved": {
      const targetPage = await getPage();
      const timeoutMs = Math.max(1000, Number(args.timeout_ms || 120000));
      const started = Date.now();

      const initial = await detectCaptcha(targetPage);

      if (!initial.present) {
        return textResult("No captcha detected on the page.");
      }

      while (Date.now() - started < timeoutMs) {
        await targetPage.waitForTimeout(1000);

        const state = await detectCaptcha(targetPage);

        if (!state.present) {
          return textResult(
            `Captcha solved (was ${initial.provider || "unknown"}). Elapsed: ${Math.round(
              (Date.now() - started) / 1000
            )}s.`
          );
        }
      }

      return textResult(
        `Timed out after ${Math.round(
          timeoutMs / 1000
        )}s — captcha still present (${
          initial.provider || "unknown"
        }). A human needs to solve it in the browser.`
      );
    }

    case "browser.extract": {
      const targetPage = await getPage();
      const mode = String(args.mode || "text");

      if (mode === "title") {
        return textResult(await targetPage.title());
      }

      if (mode === "url") {
        return textResult(targetPage.url());
      }

      if (mode === "html") {
        const html = await targetPage.content();
        return textResult(html.slice(0, 50000));
      }

      if (mode === "links") {
        const links = await targetPage.evaluate(() =>
          Array.from(document.querySelectorAll("a"))
            .slice(0, 200)
            .map((a) => ({
              text: ((a as HTMLElement).innerText || a.textContent || "")
                .trim()
                .slice(0, 120),
              href: (a as HTMLAnchorElement).href,
            }))
        );

        return jsonResult(links);
      }

      const text = await targetPage.evaluate(() =>
        (
          document.body && document.body.innerText
            ? document.body.innerText
            : document.documentElement.textContent || ""
        ).slice(0, 20000)
      );

      const captcha = await detectCaptcha(targetPage);

      const captchaLine = captcha.present
        ? `\n⚠️ CAPTCHA DETECTED (${captcha.provider || "unknown"}${
            captcha.matchedText ? ` — "${captcha.matchedText}"` : ""
          }) — a human must solve it in the browser before the pending action completes.`
        : "\nCaptcha: none";

      return textResult(
        `URL: ${targetPage.url()}\nTitle: ${await targetPage.title()}${captchaLine}\n\n${text}`
      );
    }

    case "browser.tabs": {
      await ensureBrowser();

      if (!context) {
        return errorResult("Browser is not started.");
      }

      const action = String(args.action || "list");

      if (action === "list") {
        const pages = context.pages();

        const tabs = await Promise.all(
          pages.map(async (tab, index) => ({
            index,
            url: tab.url(),
            title: await tab.title().catch(() => ""),
          }))
        );

        return jsonResult(tabs);
      }

      if (action === "open") {
        const url = String(args.url || "about:blank");

        if (url !== "about:blank") {
          assertAllowedUrl(url);
        }

        const newPage = await context.newPage();

        if (url !== "about:blank") {
          await newPage.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 60000,
          });
        }

        page = newPage;

        return textResult(`Opened new tab: ${newPage.url()}`);
      }

      if (action === "switch") {
        const pages = context.pages();
        const index = Number(args.index || 0);

        if (!pages[index]) {
          return errorResult(`Tab index ${index} not found.`);
        }

        page = pages[index];
        await page.bringToFront();

        return textResult(`Switched to tab ${index}: ${page.url()}`);
      }

      return errorResult("Unknown browser.tabs action. Use list, open, or switch.");
    }

    case "browser.close": {
      if (context) {
        await context.close();
      }

      context = null;
      page = null;

      clearElementMap();
      pendingConfirmations.clear();

      return textResult("Browser closed.");
    }

    default: {
      return errorResult(`Unknown tool: ${name}`);
    }
  }
}

const server = new Server(
  {
    name: SERVER_NAME,
    version: SERVER_VERSION,
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: TOOLS,
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
  const name = String(request.params.name);
  const args = (request.params.arguments || {}) as Record<string, unknown>;

  try {
    return await callTool(name, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return errorResult(message);
  }
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
