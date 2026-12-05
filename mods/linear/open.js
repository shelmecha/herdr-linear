import { exec, window, checking } from "herdr";

export function safeUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function openerForPlatform(safeHttpsUrl, platform) {
  if (platform === "macos") return ["open", ["--", safeHttpsUrl]];
  if (platform === "windows") return ["rundll32", ["url.dll,FileProtocolHandler", safeHttpsUrl]];
  return ["xdg-open", [safeHttpsUrl]];
}

export function openUrl(url, cx = null) {
  if (checking()) return;
  const safe = safeUrl(url);
  if (!safe) return;
  if (cx && typeof cx.open_url === "function") {
    cx.open_url(safe);
    return;
  }
  const [command, args] = openerForPlatform(safe, window()?.platform);
  exec(command, args).catch(() => {});
}
