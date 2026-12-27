/**
 * SUSI AI — Deep Browser Automation Engine
 * 
 * Provides automated web page rendering, DOM inspection, text extraction,
 * interactive element mapping (links, buttons, inputs), and headless screenshot capture
 * using native Chromium (Edge / Chrome) with an intelligent, zero-crash HTTP fallback.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';

export interface BrowserElement {
  tag: string;
  type?: string;
  text?: string;
  name?: string;
  href?: string;
  id?: string;
  selector?: string;
}

export interface BrowserNavigationResult {
  success: boolean;
  url: string;
  title: string;
  status?: number;
  textContent: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  interactiveElements: BrowserElement[];
  screenshotBase64?: string;
  error?: string;
  engineUsed: 'native_headless_chromium' | 'fast_dom_extractor';
}

export class BrowserAutomationEngine {
  private static cachedBinaryPath: string | null = null;

  /**
   * Discovers installed Chromium binaries on the host OS.
   * On Windows, Microsoft Edge is guaranteed on Windows 10/11.
   */
  public static locateChromiumBinary(): string | null {
    if (this.cachedBinaryPath && fs.existsSync(this.cachedBinaryPath)) {
      return this.cachedBinaryPath;
    }

    if (process.platform === 'win32') {
      const candidates = [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
      ];

      for (const candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) {
          this.cachedBinaryPath = candidate;
          return candidate;
        }
      }
    } else if (process.platform === 'darwin') {
      const macCandidates = [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
      ];
      for (const candidate of macCandidates) {
        if (fs.existsSync(candidate)) {
          this.cachedBinaryPath = candidate;
          return candidate;
        }
      }
    } else {
      // Linux
      const linuxCandidates = [
        '/usr/bin/google-chrome',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        '/usr/bin/microsoft-edge',
      ];
      for (const candidate of linuxCandidates) {
        if (fs.existsSync(candidate)) {
          this.cachedBinaryPath = candidate;
          return candidate;
        }
      }
    }

    return null;
  }

  /**
   * SSRF and URL validation guard
   */
  public static validateTargetUrl(rawUrl: string): { valid: boolean; error?: string; url?: URL } {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'Only http and https protocols are permitted for browser navigation.' };
      }

      const host = parsed.hostname.toLowerCase();
      // Block AWS, GCP, Azure metadata endpoints
      if (
        host === '169.254.169.254' ||
        host === 'metadata.google.internal' ||
        host === 'instance-data' ||
        host === '100.100.100.200'
      ) {
        return { valid: false, error: 'Blocked attempt to access cloud metadata endpoint.' };
      }

      return { valid: true, url: parsed };
    } catch {
      return { valid: false, error: 'Malformed target URL provided.' };
    }
  }

  /**
   * Parses HTML string into structured navigation result
   */
  public static extractStructuredDataFromHtml(html: string, targetUrl: string): {
    title: string;
    headings: string[];
    textContent: string;
    links: Array<{ text: string; href: string }>;
    interactiveElements: BrowserElement[];
  } {
    // 1. Title
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : 'Untitled Page';

    // 2. Headings (h1, h2, h3)
    const headings: string[] = [];
    const headingMatches = html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi);
    for (const match of headingMatches) {
      const clean = match[1].replace(/<[^>]+>/g, '').trim();
      if (clean && !headings.includes(clean)) {
        headings.push(clean);
      }
    }

    // 3. Links
    const links: Array<{ text: string; href: string }> = [];
    const linkMatches = html.matchAll(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    for (const match of linkMatches) {
      const href = match[1].trim();
      const text = match[2].replace(/<[^>]+>/g, '').trim();
      if (href && (href.startsWith('http') || href.startsWith('/'))) {
        let fullHref = href;
        try {
          fullHref = new URL(href, targetUrl).toString();
        } catch {}
        if (!links.some((l) => l.href === fullHref)) {
          links.push({ text: text || fullHref, href: fullHref });
        }
      }
      if (links.length >= 30) break; // Limit extracted links
    }

    // 4. Interactive Elements (Buttons & Inputs)
    const interactiveElements: BrowserElement[] = [];
    const buttonMatches = html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gi);
    for (const match of buttonMatches) {
      const text = match[1].replace(/<[^>]+>/g, '').trim();
      if (text) {
        interactiveElements.push({ tag: 'button', text });
      }
      if (interactiveElements.length >= 15) break;
    }

    const inputMatches = html.matchAll(/<input\s+([^>]+)>/gi);
    for (const match of inputMatches) {
      const attrs = match[1];
      const typeMatch = attrs.match(/type=["']([^"']+)["']/i);
      const nameMatch = attrs.match(/name=["']([^"']+)["']/i);
      const placeholderMatch = attrs.match(/placeholder=["']([^"']+)["']/i);
      const idMatch = attrs.match(/id=["']([^"']+)["']/i);

      interactiveElements.push({
        tag: 'input',
        type: typeMatch ? typeMatch[1] : 'text',
        name: nameMatch ? nameMatch[1] : undefined,
        text: placeholderMatch ? placeholderMatch[1] : undefined,
        id: idMatch ? idMatch[1] : undefined,
      });
      if (interactiveElements.length >= 30) break;
    }

    // 5. Clean Text Content
    let textContent = html
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
      .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, ' ')
      .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();

    // Cap at reasonable context window for LLMs
    if (textContent.length > 8000) {
      textContent = textContent.slice(0, 8000) + '... [truncated]';
    }

    return {
      title,
      headings,
      textContent,
      links,
      interactiveElements,
    };
  }

  /**
   * Executes headless Chromium to render the page and dump the evaluated DOM.
   */
  public static async executeHeadlessChromium(
    binaryPath: string,
    targetUrl: string,
    captureScreenshot = false
  ): Promise<{ html: string; screenshotBase64?: string }> {
    return new Promise((resolve, reject) => {
      const tempDir = os.tmpdir();
      const screenshotPath = captureScreenshot
        ? path.join(tempDir, `susi_browse_snap_${Date.now()}.png`)
        : null;

      const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--window-size=1280,800',
        '--dump-dom',
      ];

      if (screenshotPath) {
        args.push(`--screenshot=${screenshotPath}`);
      }

      args.push(targetUrl);

      let stdout = '';
      let stderr = '';

      const child = spawn(binaryPath, args, {
        timeout: 15000,
        windowsHide: true,
      });

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      child.on('error', (err) => {
        reject(err);
      });

      child.on('close', (code) => {
        let screenshotBase64: string | undefined;
        if (screenshotPath && fs.existsSync(screenshotPath)) {
          try {
            const buf = fs.readFileSync(screenshotPath);
            screenshotBase64 = `data:image/png;base64,${buf.toString('base64')}`;
            fs.unlinkSync(screenshotPath);
          } catch {}
        }

        if (stdout.trim().length > 0) {
          resolve({ html: stdout, screenshotBase64 });
        } else {
          reject(new Error(`Headless browser exited with code ${code}: ${stderr.slice(0, 200)}`));
        }
      });
    });
  }

  /**
   * Fast HTTP fallback when headless browser is unavailable or timed out.
   */
  public static async executeHttpFallback(targetUrl: string): Promise<string> {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 SUSI/1.0',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }

    return await res.text();
  }

  /**
   * Main unified entry point: Navigates to a webpage, extracts content, elements, and optional screenshot.
   */
  public static async navigateAndExtract(
    targetUrl: string,
    options: { captureScreenshot?: boolean } = {}
  ): Promise<BrowserNavigationResult> {
    const validation = this.validateTargetUrl(targetUrl);
    if (!validation.valid || !validation.url) {
      return {
        success: false,
        url: targetUrl,
        title: 'Validation Error',
        textContent: '',
        headings: [],
        links: [],
        interactiveElements: [],
        error: validation.error || 'Invalid target URL',
        engineUsed: 'fast_dom_extractor',
      };
    }

    const cleanUrl = validation.url.toString();
    const binary = this.locateChromiumBinary();

    // Strategy 1: Attempt Headless Chromium if available
    if (binary) {
      try {
        const { html, screenshotBase64 } = await this.executeHeadlessChromium(
          binary,
          cleanUrl,
          options.captureScreenshot
        );
        const structured = this.extractStructuredDataFromHtml(html, cleanUrl);
        return {
          success: true,
          url: cleanUrl,
          title: structured.title,
          textContent: structured.textContent,
          headings: structured.headings,
          links: structured.links,
          interactiveElements: structured.interactiveElements,
          screenshotBase64,
          engineUsed: 'native_headless_chromium',
        };
      } catch (err) {
        console.warn('[BrowserAutomation] Headless Chromium run failed, falling back to HTTP extractor:', (err as Error).message);
      }
    }

    // Strategy 2: Fast HTTP DOM extractor fallback
    try {
      const html = await this.executeHttpFallback(cleanUrl);
      const structured = this.extractStructuredDataFromHtml(html, cleanUrl);
      return {
        success: true,
        url: cleanUrl,
        title: structured.title,
        textContent: structured.textContent,
        headings: structured.headings,
        links: structured.links,
        interactiveElements: structured.interactiveElements,
        engineUsed: 'fast_dom_extractor',
      };
    } catch (err) {
      return {
        success: false,
        url: cleanUrl,
        title: 'Navigation Failed',
        textContent: '',
        headings: [],
        links: [],
        interactiveElements: [],
        error: (err as Error).message,
        engineUsed: 'fast_dom_extractor',
      };
    }
  }
}

