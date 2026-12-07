import { browser } from "wxt/browser";
import { LANGUAGES } from "@/lib/languages";

export function message(key: string, substitutions?: string | string[]): string {
  // WXT generates literal overloads, while data-i18n values are read from the DOM at runtime.
  return (browser.i18n.getMessage as (key: string, values?: string | string[]) => string)(key, substitutions);
}

const LOCALE_ATTRIBUTES = [
  ["data-i18n", null],
  ["data-i18n-title", "title"],
  ["data-i18n-placeholder", "placeholder"],
  ["data-i18n-aria-label", "aria-label"]
] as const;

export function localizePage(): string {
  const locale = message("locale") || "en";
  document.documentElement.lang = locale;
  for (const [data, attribute] of LOCALE_ATTRIBUTES) {
    for (const element of document.querySelectorAll(`[${data}]`)) {
      const text = message(element.getAttribute(data) ?? "");
      if (attribute) element.setAttribute(attribute, text);
      else element.textContent = text;
    }
  }
  return locale;
}

export function populateLanguages(locale: string, ...selects: HTMLSelectElement[]): void {
  const displayNames = new Intl.DisplayNames(locale, { type: "language" });
  for (const [code, endonym] of LANGUAGES) {
    const displayCode = code === "zh-CN" ? "zh-Hans" : code === "zh-TW" ? "zh-Hant" : code;
    const name = displayNames.of(displayCode) ?? endonym;
    for (const select of selects) select.add(new Option(name, code));
  }
}

export function showProgress(bar: HTMLProgressElement, fraction?: number): string | undefined {
  if (fraction === undefined || !Number.isFinite(fraction)) {
    bar.removeAttribute("value");
    return undefined;
  }
  bar.value = Math.max(0, Math.min(1, fraction));
  return new Intl.NumberFormat(document.documentElement.lang, { style: "percent" }).format(bar.value);
}
