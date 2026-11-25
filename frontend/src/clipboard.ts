/** copy text; also on plain-http pages (a LAN address), where the clipboard API is switched off */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* fall back */ }
  const t = document.createElement('textarea')
  t.value = text
  t.style.cssText = 'position:fixed;opacity:0'
  document.body.append(t)
  t.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { /* not allowed */ }
  t.remove()
  return ok
}
