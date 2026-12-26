// Browsers leave out two features on a plain http:// address other than localhost, which is how a home server
// is usually opened. Without them, adding something or pressing a copy button threw an error and did nothing.
// Import this before anything else.

if (typeof crypto.randomUUID !== "function") {
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 9562 variant
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

if (!navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copyThroughSelection } });
}

/** The older way to copy. It selects a hidden element, not an input, so an open dialog keeps its focus. */
async function copyThroughSelection(text: string): Promise<void> {
  const holder = document.createElement("span");
  holder.textContent = text;
  holder.style.cssText = "position:fixed;top:0;opacity:0;white-space:pre;user-select:text;-webkit-user-select:text";
  document.body.append(holder);
  const selection = window.getSelection();
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData?.setData("text/plain", text);
  };
  document.addEventListener("copy", onCopy, true);
  try {
    selection?.selectAllChildren(holder);
    if (!document.execCommand("copy")) throw new Error("The browser refused to copy.");
  } finally {
    document.removeEventListener("copy", onCopy, true);
    selection?.removeAllRanges();
    holder.remove();
  }
}

export {};
