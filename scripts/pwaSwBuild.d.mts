export const SW_VERSION_PLACEHOLDER: string;
export const SW_PRECACHE_PLACEHOLDER: string;

export function collectPrecacheUrls(distDir: string): string[];
export function computePrecacheVersion(distDir: string, urls: string[]): string;
export function renderServiceWorkerTemplate(
  template: string,
  opts: { version: string; precacheUrls: string[] },
): string;
