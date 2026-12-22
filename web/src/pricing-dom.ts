// The DOM half of the pricing section's two pick-ones (web/src/pricing.ts): Monthly / Yearly and Team size.
// Each is native radios and CSS; a render makes fresh radios, so this remembers the visitor's choices and
// checks them again. Run after every paint of a root that may hold them.

const picked: Record<string, string | null> = { "site-interval": null, "site-seats": null };
const bound = new WeakSet<ParentNode>();

export function mountPricing(root: ParentNode): void {
  for (const [name, value] of Object.entries(picked)) {
    if (value === null) continue;
    const radio = [...root.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].find((r) => r.value === value);
    if (radio) radio.checked = true;
  }
  if (bound.has(root)) return;
  bound.add(root);
  root.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.name in picked && t.checked) picked[t.name] = t.value;
  });
}
